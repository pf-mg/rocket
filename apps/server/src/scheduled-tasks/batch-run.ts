import { lstat, mkdir, rm, rmdir } from "node:fs/promises";
import { dirname, join } from "node:path";

import type {
  ScheduledTask,
  ScheduledTaskBatchCounts,
  ScheduledTaskBatchItem,
  ScheduledTaskDenialGroup,
  ScheduledTaskFallbackCode,
  ScheduledTaskIssue,
  ScheduledTaskModel,
  ScheduledTaskOrigin,
  ScheduledTaskPolicy,
} from "@openwork/types/scheduled-tasks";

import { autonomyExecutionDir } from "../autonomy-policy.js";
import { commandPackInstructions, type CommandPack } from "../command-packs.js";
import { ExecutionJournal } from "../execution-journal.js";
import type { AutonomySessionRule } from "../execution-runner.js";
import type { ExecutionRecord, ExecutionTaskRecord } from "../execution-types.js";
import {
  batchPrompt,
  csvLines,
  describeBlocked,
  itemFolderNames,
  listOutputFiles,
  moveWithoutOverwrite,
  promptAttachment,
  recoverMove,
  writeNewFile,
  type MoveOptions,
} from "./batch-files.js";
import {
  publicItem,
  SAME_TIME_MS,
  type BatchItem,
  type BatchManifest,
  type BatchRunStore,
  type ProcessedRegistry,
} from "./batch-store.js";
import {
  ScheduledPromptExecutor,
  ScheduledRunError,
  type ModelInspection,
  type ScheduledPromptExecutorOptions,
  type ScheduledTaskEngine,
} from "./executor.js";
import { denialFromJournal, modelKey, sameDenial, taskCommandPacks } from "./policy.js";
import { isOverloadMessage } from "./slots.js";

export const MAX_ITEM_ATTEMPTS = 2;
/** Failures in a row, for the same reason, that take a model out of the batch. */
export const UNAVAILABLE_STREAK = 5;
/** Files in a row that end for the same reason: the others would end the same way. */
export const SAME_FAILURE_STREAK = 5;
const MAX_WORKERS = 8;
const PREVIEW_CHARS = 200;
const MAX_CSV_PATHS = 20;

/**
 * Every use of the tool becomes a question the policy of the conversation
 * answers, except for what the engine configuration already refuses.
 */
function askRules(permission: string, configured: AutonomySessionRule[]): AutonomySessionRule[] {
  const own = configured.filter((rule) => rule.permission === permission || rule.permission === "*");
  const denies = own.some((rule) => rule.action === "deny");
  return [
    { permission, pattern: "*", action: "ask" },
    ...(denies ? own.map((rule): AutonomySessionRule => ({ permission, pattern: rule.pattern, action: rule.action === "deny" ? "deny" : "ask" })) : []),
  ];
}

const deny = (permission: string): AutonomySessionRule => ({ permission, pattern: "*", action: "deny" });

/** The engine does not even offer a tool denied for every pattern. */
function closedTools(policy: ScheduledTaskPolicy): string[] {
  return [
    ...(policy.operations.includes("web") ? [] : ["webfetch", "websearch", "codesearch"]),
    ...(policy.operations.includes("browser") ? [] : ["browser_*"]),
  ];
}

/** For a task that is not a batch. Subagents would run outside its choices. */
export function taskRules(policy: ScheduledTaskPolicy, configured: AutonomySessionRule[]): AutonomySessionRule[] {
  return [...askRules("bash", configured), ...["task", ...closedTools(policy)].map(deny)];
}

function itemRules(
  policy: ScheduledTaskPolicy,
  packs: CommandPack[],
  configured: AutonomySessionRule[],
  attended: boolean,
  /** MCP servers left out with the internet; null when it is allowed. */
  connectors: string[] | null,
): AutonomySessionRule[] {
  const denied = [
    ...closedTools(policy),
    ...(connectors ? ["openwork_execute", ...connectors.map((name) => `${name.replace(/[^a-zA-Z0-9_-]/g, "_")}_*`)] : []),
    ...(attended || packs.length > 0 || policy.operations.includes("shell") ? [] : ["bash"]),
    ...(attended || policy.allowQuestions ? [] : ["question"]),
  ];
  return [...askRules("edit", configured), ...askRules("bash", configured), deny("task"), ...denied.map(deny)];
}

/** Warnings about the result itself. A refused operation alone is only a detail. */
const RESULT_WARNINGS = new Set(["output_limit", "no_answer", "no_files"]);

function hasResultWarning(item: BatchItem): boolean {
  return item.status === "done" && item.warnings.some((warning) => RESULT_WARNINGS.has(warning));
}

/** Without the whole result, and with the original still in place to try again. */
export function isUnfinished(item: BatchItem): boolean {
  return item.status === "failed" || item.status === "blocked" || (hasResultWarning(item) && !item.movedTo);
}

export type BatchRunOptions = {
  engine: ScheduledTaskEngine;
  workspaceRoot: string;
  workspaceId: string;
  /** Read at every file, so an edit applies to the files that are left. */
  task: () => ScheduledTask;
  /** Also read at every file. */
  policy: () => ScheduledTaskPolicy;
  portuguese: boolean;
  /** MCP servers to leave out; null when the batch may use them. */
  connectors: () => Promise<string[] | null>;
  toolRules: () => Promise<AutonomySessionRule[]>;
  inspect: (model: ScheduledTaskModel) => Promise<ModelInspection>;
  acquireSlot: (model: ScheduledTaskModel, origin: ScheduledTaskOrigin, signal: AbortSignal) => Promise<() => void>;
  onOverload: (model: ScheduledTaskModel) => void;
  onSuccess: (model: ScheduledTaskModel) => void;
  onBrowser: () => void;
  onModel: (model: ScheduledTaskModel) => void;
  onFallback: (reason: { code: ScheduledTaskFallbackCode; message: string }) => void;
  onPause: (issue: ScheduledTaskIssue) => void;
  /** True while at least one conversation waits for the person. */
  onWaiting: (waiting: boolean) => void;
  sleep: ScheduledPromptExecutorOptions["sleep"];
  retryDelayMs: number;
  now: () => number;
  turn: Pick<
    ScheduledPromptExecutorOptions,
    "pollIntervalMs" | "turnTimeoutMs" | "idleTimeoutMs" | "retryTimeoutMs" | "startTimeoutMs" | "settledPolls"
  >;
  move?: MoveOptions;
};

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.message === "aborted");
}

/** One execution of a batch: its files, their state and the workers. */
export class BatchRun {
  readonly items: BatchItem[];
  readonly manifest: BatchManifest;
  test = false;
  private revision: number;
  private paused = false;
  private intake = new AbortController();
  private useFallback = false;
  private streak: { key: string; count: number; items: Set<BatchItem> } = { key: "", count: 0, items: new Set() };
  private sameFailure = { key: "", count: 0 };
  private folders: string[] | null = null;
  private readonly inFlight = new Set<BatchItem>();
  private wake: Array<() => void> = [];
  private gate: Promise<void> | null = null;

  constructor(
    readonly store: BatchRunStore,
    private readonly registry: ProcessedRegistry,
    state: { manifest: BatchManifest; items: BatchItem[]; revision: number },
  ) {
    this.manifest = state.manifest;
    this.items = state.items;
    this.revision = state.revision;
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  counts(): ScheduledTaskBatchCounts {
    const counts = { total: this.items.length, done: 0, failed: 0, blocked: 0, running: 0, remaining: 0 };
    for (const { status } of this.items) {
      if (status === "done" || status === "failed" || status === "blocked") counts[status] += 1;
      else if (status === "pending") counts.remaining += 1;
      else counts.running += 1;
    }
    return counts;
  }

  hasWarnings(): boolean {
    return this.items.some(hasResultWarning);
  }

  averageMs(): number | null {
    let total = 0;
    let count = 0;
    for (const item of this.items) {
      if (item.status !== "done" || item.startedAt === null || item.finishedAt === null) continue;
      total += item.finishedAt - item.startedAt;
      count += 1;
    }
    return count ? total / count : null;
  }

  moved(): number {
    return this.items.filter((item) => item.movedTo).length;
  }

  changes(since: number): { revision: number; items: ScheduledTaskBatchItem[] } {
    return {
      revision: this.revision,
      items: this.items.filter((item) => since <= 0 || item.revision > since).map(publicItem),
    };
  }

  usesSession(sessionId: string): boolean {
    for (const item of this.inFlight) if (item.sessionId === sessionId) return true;
    return false;
  }

  sessionIds(): string[] {
    return [...this.inFlight].flatMap((item) => (item.sessionId ? [item.sessionId] : []));
  }

  private async update(item: BatchItem, change: Partial<BatchItem>, durable = false): Promise<void> {
    this.revision += 1;
    Object.assign(item, change, { revision: this.revision });
    await this.store.save(item, durable);
  }

  /** Puts back what a closed Rocket left halfway. Finished files stay as they are. */
  async recover(): Promise<void> {
    for (const item of this.items) {
      if (item.status === "running" || item.status === "waiting") await this.requeue(item, true);
      if (item.movingTo && !item.movedTo) {
        const done = await recoverMove(item.path, item.movingTo).catch(() => false);
        await this.update(item, done ? { movedTo: item.movingTo, movingTo: null } : { movingTo: null }, true);
      }
    }
  }

  private async requeue(item: BatchItem, giveBackAttempt: boolean): Promise<void> {
    await this.update(item, {
      status: "pending",
      attempts: giveBackAttempt ? Math.max(0, item.attempts - 1) : item.attempts,
      startedAt: null,
      finishedAt: null,
      error: null,
      unavailable: false,
    });
  }

  /** Only files that failed or were blocked go back to the queue. */
  async retryFailed(only: (item: BatchItem) => boolean = ({ status }) => status === "failed" || status === "blocked"): Promise<number> {
    const failed = this.items.filter(only);
    for (const item of failed) {
      // A new conversation: the old one carries the failure in its context.
      await this.update(item, {
        status: "pending", attempts: 0, sessionId: null, error: null, unavailable: false,
        preview: null, warnings: [], blockedOperations: [], denials: [], startedAt: null, finishedAt: null,
      });
    }
    this.notify();
    return failed.length;
  }

  /** Refusals a pack would lift, one line for each kind. */
  denied(): ScheduledTaskDenialGroup[] {
    const groups = new Map<string, ScheduledTaskDenialGroup>();
    for (const item of this.items) {
      const seen = new Set<string>();
      for (const { action, packs, target } of item.denials ?? []) {
        const key = `${action}:${packs.join()}`;
        if (!packs.length || seen.has(key)) continue;
        seen.add(key);
        const group = groups.get(key) ?? { action, packs, target, files: 0, done: 0 };
        groups.set(key, group);
        if (item.status === "done" && !isUnfinished(item)) group.done += 1;
        else group.files += 1;
      }
    }
    return [...groups.values()].filter((group) => group.files + group.done > 0);
  }

  pause(): void {
    this.paused = true;
    this.intake.abort();
    this.notify();
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** Also undoes a pause whose last files are still finishing. */
  resume(): void {
    this.paused = false;
    this.useFallback = false;
    this.resetStreak();
    this.sameFailure = { key: "", count: 0 };
    if (this.intake.signal.aborted) this.intake = new AbortController();
    this.notify();
  }

  // -------------------------------------------------------------------------
  // Workers
  // -------------------------------------------------------------------------

  /** Processes the queue until it ends, someone pauses it or `signal` aborts. */
  async run(options: BatchRunOptions, signal: AbortSignal): Promise<"finished" | "paused"> {
    const stop = () => {
      this.intake.abort();
      this.notify();
    };
    signal.addEventListener("abort", stop, { once: true });
    try {
      options.onModel(this.currentModel(options));
      do {
        const workers = Math.min(MAX_WORKERS, Math.max(1, this.items.length));
        await Promise.all(Array.from({ length: workers }, () => this.work(options, signal)));
        if (signal.aborted) throw new Error("aborted");
      } while (!this.paused && this.items.some((item) => item.status === "pending"));
      return this.paused && this.items.some((item) => item.status === "pending") ? "paused" : "finished";
    } finally {
      signal.removeEventListener("abort", stop);
      await this.store.settled();
    }
  }

  private currentModel(options: BatchRunOptions): ScheduledTaskModel {
    const task = options.task();
    return this.useFallback && task.fallbackModel ? task.fallbackModel : task.model;
  }

  private notify(): void {
    const waiting = this.wake;
    this.wake = [];
    for (const resolve of waiting) resolve();
  }

  private async work(options: BatchRunOptions, signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      if (this.paused || !this.items.some((item) => item.status === "pending")) {
        // A file in progress may still come back to the queue, and the person
        // may continue before the last ones finish.
        if (this.inFlight.size === 0) return;
        await new Promise<void>((resolve) => this.wake.push(resolve));
        continue;
      }
      if (this.gate) {
        await this.gate;
        continue;
      }
      const model = this.currentModel(options);
      const verdict = await options.inspect(model);
      if (this.gate || this.paused || modelKey(model) !== modelKey(this.currentModel(options))) continue;
      if (verdict.kind !== "ok") {
        this.hold(options, verdict, signal);
        continue;
      }
      let release: () => void;
      try {
        release = await options.acquireSlot(model, verdict.origin, this.intake.signal);
      } catch {
        continue;
      }
      try {
        if (signal.aborted || this.paused || this.gate) continue;
        if (modelKey(model) !== modelKey(this.currentModel(options))) continue;
        const item = this.items.find((candidate) => candidate.status === "pending");
        if (!item) continue;
        this.inFlight.add(item);
        try {
          await this.process(item, model, options, signal);
        } finally {
          this.inFlight.delete(item);
          options.onWaiting(this.items.some((candidate) => candidate.status === "waiting"));
        }
      } finally {
        release();
        this.notify();
      }
    }
  }

  /** The model cannot be used right now: one shared wait, one failure counted. */
  private hold(options: BatchRunOptions, verdict: Exclude<ModelInspection, { kind: "ok" }>, signal: AbortSignal): void {
    if (verdict.kind === "blocked") {
      this.replaceModel(options, { code: "policy_blocked", message: verdict.issue.message }, verdict.issue);
      return;
    }
    const issue = verdict.kind === "engine_error"
      ? { code: "engine_unavailable", message: verdict.message }
      : { code: verdict.code, message: verdict.message };
    if (this.countUnavailable(options, verdict.kind === "engine_error" ? "engine" : "model", issue, null)) return;
    this.gate = options.sleep(options.retryDelayMs, signal).catch(() => undefined).then(() => { this.gate = null; });
  }

  private resetStreak(): void {
    this.streak = { key: "", count: 0, items: new Set() };
  }

  /** True when this failure ended the use of the current model. */
  private countUnavailable(
    options: BatchRunOptions,
    source: "model" | "engine",
    issue: ScheduledTaskIssue,
    item: BatchItem | null,
  ): boolean {
    const key = `${source}:${issue.code}`;
    if (this.streak.key !== key) this.streak = { key, count: 0, items: new Set() };
    this.streak.count += 1;
    if (item) this.streak.items.add(item);
    if (this.streak.count < UNAVAILABLE_STREAK) return false;
    const reason = source === "model"
      ? { code: issue.code as ScheduledTaskFallbackCode, message: issue.message }
      : null;
    this.replaceModel(options, reason, issue);
    return true;
  }

  /** Blocks and failures that say nothing about the model being away. */
  private countSameFailure(options: BatchRunOptions, issue: ScheduledTaskIssue): void {
    const key = issue.code === "execution_failed" ? `${issue.code}:${issue.message}` : issue.code;
    if (this.sameFailure.key !== key) this.sameFailure = { key, count: 0 };
    this.sameFailure.count += 1;
    if (this.sameFailure.count < SAME_FAILURE_STREAK || this.paused) return;
    if (!this.items.some((item) => item.status === "pending")) return;
    this.sameFailure = { key: "", count: 0 };
    this.pause();
    options.onPause({ code: `repeated:${issue.code}`, message: issue.message });
  }

  /** The fallback takes what is left or, without one, the batch stops. */
  private replaceModel(
    options: BatchRunOptions,
    reason: { code: ScheduledTaskFallbackCode; message: string } | null,
    issue: ScheduledTaskIssue,
  ): void {
    // Those files were never judged, only the model was away.
    const affected = this.streak.items;
    this.resetStreak();
    for (const item of affected) {
      if (item.status === "failed" && item.unavailable) void this.update(item, { status: "pending", attempts: 0, error: null, unavailable: false, startedAt: null, finishedAt: null });
      else if (item.status === "pending") void this.update(item, { attempts: 0 });
    }
    const { fallbackModel } = options.task();
    if (reason && fallbackModel && !this.useFallback) {
      this.useFallback = true;
      options.onFallback(reason);
      options.onModel(fallbackModel);
      // Whoever was in the queue of the first provider has to leave it.
      this.intake.abort();
      this.intake = new AbortController();
    } else {
      this.pause();
      options.onPause(issue);
    }
    this.notify();
  }

  // -------------------------------------------------------------------------
  // One file
  // -------------------------------------------------------------------------

  outputFolder(item: Pick<BatchItem, "index">): string {
    this.folders ??= itemFolderNames(this.items.map((entry) => entry.name));
    return join(this.manifest.outputDirectory, ...this.folders[item.index]!.split("/"));
  }

  private async process(item: BatchItem, model: ScheduledTaskModel, options: BatchRunOptions, signal: AbortSignal): Promise<void> {
    const { batch } = this.manifest;
    // Marked before the first await, so no other worker takes the same file.
    const started = this.update(item, {
      status: "running", attempts: item.attempts + 1, model, startedAt: options.now(), finishedAt: null,
      error: null, warnings: [], blockedOperations: [], denials: [],
    });
    const fail = async (issue: ScheduledTaskIssue, change: Partial<BatchItem> = {}) => {
      await this.update(item, { status: "failed", error: issue, finishedAt: options.now(), ...change }, true);
      if (!change.unavailable) this.countSameFailure(options, issue);
    };
    const retryOrFail = async (issue: ScheduledTaskIssue, change: Partial<BatchItem> = {}) => {
      if (item.attempts < MAX_ITEM_ATTEMPTS) await this.update(item, { status: "pending", error: issue, startedAt: null, ...change });
      else await fail(issue, change);
    };
    await started;

    const before = await lstat(item.path).catch(() => null);
    if (!before?.isFile()) return await fail({ code: "file_missing", message: "O arquivo não está mais na origem." });
    if (before.size !== item.bytes || before.mtimeMs !== item.mtimeMs) {
      await this.update(item, { bytes: before.size, mtimeMs: before.mtimeMs });
    }

    const outputFolder = this.outputFolder(item);
    const executionId = `${this.manifest.runId}_${item.index}`;
    const journal = new ExecutionJournal(options.workspaceRoot, executionId);
    const policy = options.policy();
    const task = options.task();
    const packs = taskCommandPacks(task);
    let executor: ScheduledPromptExecutor | null = null;
    let outcome: ScheduledPromptExecutor["outcome"] = null;
    let asked = false;
    try {
      if (batch.output !== "answer") await mkdir(outputFolder, { recursive: true });
      const attachment = await promptAttachment(item).catch(() => null);
      const attended = task.mode !== "fully";
      const [connectors, configured] = await Promise.all([options.connectors(), options.toolRules()]).catch((error: unknown) => {
        throw new ScheduledRunError("failed", { code: "engine_unavailable", message: error instanceof Error ? error.message : String(error) }, "engine");
      });
      const rules = itemRules(policy, packs, configured, attended, connectors);
      const access = JSON.stringify(packs.length ? { rules, packs } : rules);
      const sessionId = item.access === access ? item.sessionId : null;
      await this.update(item, { access });
      executor = new ScheduledPromptExecutor({
        engine: options.engine,
        workspaceRoot: options.workspaceRoot,
        parentSessionId: task.sessionId,
        // Starts like every run of the task: that is how the app knows whose it is.
        sessionTitle: `${task.name} · ${item.name}`,
        sessionId,
        sessionRules: rules,
        portuguese: options.portuguese,
        model,
        // Retries and the fallback belong to the batch, not to each file.
        fallbackModel: null,
        retryDelaysMs: [],
        inspectModel: options.inspect,
        acquireSlot: async () => () => undefined,
        sleep: options.sleep,
        files: attachment ? [attachment] : [],
        writablePaths: [
          ...(batch.output === "answer" ? [] : [outputFolder]),
          ...(batch.editOriginals ? [item.path] : []),
        ],
        protectedPaths: batch.source.kind === "folder" ? [batch.baseDirectory] : batch.source.paths,
        listFiles: () => (batch.output === "answer" ? Promise.resolve([]) : listOutputFiles(outputFolder)),
        onModel: () => undefined,
        onFallback: () => undefined,
        onAttempt: () => undefined,
        onSession: (sessionId) => { void this.update(item, { sessionId }); },
        onWaiting: (waiting) => {
          asked ||= waiting;
          if (item.status !== "running" && item.status !== "waiting") return;
          void this.update(item, { status: waiting ? "waiting" : "running" });
          options.onWaiting(waiting || this.items.some((candidate) => candidate.status === "waiting"));
        },
        onProviderRetry: (message) => this.reportRetry(options, model, message),
        ...options.turn,
      });
      const now = options.now();
      const execution: ExecutionRecord = {
        version: 1,
        id: executionId,
        workspaceId: options.workspaceId,
        name: item.name,
        prompt: task.prompt,
        mode: task.mode,
        status: "running",
        createdAt: now,
        updatedAt: now,
        operations: policy.operations,
        allowedDirectories: [...new Set([...policy.allowedDirectories, batch.baseDirectory, outputFolder])],
        artifactTypes: policy.artifactTypes,
        onUnauthorized: task.mode === "fully" ? "block" : "ask",
        allowQuestions: policy.allowQuestions,
        allowedCommands: policy.allowedCommands,
        packs,
        maxAttempts: 1,
        maxConcurrency: 1,
        skills: [],
        tasks: [],
        warnings: [],
      };
      await executor.execute({
        execution,
        signal,
        journal,
        task: {
          id: "task-1",
          prompt: batchPrompt({
            prompt: task.prompt,
            file: item,
            outputFolder,
            output: batch.output,
            editOriginals: batch.editOriginals,
            commands: policy.operations.includes("shell") ? policy.allowedCommands : null,
            packs: commandPackInstructions(packs),
            connectors: connectors === null,
            web: policy.operations.includes("web") || policy.operations.includes("browser"),
            attended,
            portuguese: options.portuguese,
          }),
          startedAt: now,
        } as ExecutionTaskRecord,
      });
      outcome = executor.outcome;
    } catch (error) {
      if (isAbort(error, signal)) return await this.requeue(item, true);
      const failure = error instanceof ScheduledRunError
        ? error
        : new ScheduledRunError("failed", { code: "execution_failed", message: error instanceof Error ? error.message : String(error) });
      if (failure.kind === "blocked") {
        await this.requeue(item, true);
        if (modelKey(model) === modelKey(this.currentModel(options)) && !this.paused) {
          this.replaceModel(options, { code: "policy_blocked", message: failure.issue.message }, failure.issue);
        }
        return;
      }
      if (failure.unavailable) {
        this.reportRetry(options, model, failure.issue.message);
        // An answer that left before the change of model says nothing new.
        if (this.paused || modelKey(model) !== modelKey(this.currentModel(options))) return await this.requeue(item, true);
        await retryOrFail(failure.issue, { unavailable: true });
        const ended = this.countUnavailable(options, failure.unavailable, failure.issue, item);
        if (!ended && item.status === "pending") await options.sleep(options.retryDelayMs, signal).catch(() => undefined);
        return;
      }
      this.resetStreak();
      return await retryOrFail(failure.issue, { sessionId: null });
    } finally {
      await this.collectJournal(item, journal, options).catch(() => undefined);
      await rm(autonomyExecutionDir(options.workspaceRoot, executionId), { recursive: true, force: true }).catch(() => undefined);
      if (!outcome) await rmdir(outputFolder).catch(() => undefined);
    }

    this.resetStreak();
    options.onSuccess(model);
    await this.conclude(item, outcome!, options, { fail, retryOrFail, asked });
  }

  private reportRetry(options: BatchRunOptions, model: ScheduledTaskModel, message: string): void {
    if (isOverloadMessage(message)) options.onOverload(model);
  }

  private async collectJournal(item: BatchItem, journal: ExecutionJournal, options: BatchRunOptions): Promise<void> {
    for (const entry of await journal.read()) {
      const data = entry.data && typeof entry.data === "object" ? entry.data as Record<string, unknown> : {};
      // A question nobody answers is no operation left undone.
      if (entry.type === "permission.decision" && data.decision === "deny" && typeof data.operation === "string" && data.operation !== "question") {
        const target = Array.isArray(data.paths) && typeof data.paths[0] === "string" ? `: ${data.paths[0]}` : "";
        const label = `${data.operation}${target}`;
        if (!item.blockedOperations.includes(label) && item.blockedOperations.length < 10) item.blockedOperations.push(label);
        const denial = denialFromJournal(data);
        item.denials ??= [];
        if (item.denials.length < 10 && !item.denials.some((entry) => sameDenial(entry, denial))) item.denials.push(denial);
      }
      if (entry.type === "tool.started" && typeof data.tool === "string" && /(?:^|_)browser_/.test(data.tool)) options.onBrowser();
    }
  }

  private async conclude(
    item: BatchItem,
    outcome: NonNullable<ScheduledPromptExecutor["outcome"]>,
    options: BatchRunOptions,
    end: {
      fail: (issue: ScheduledTaskIssue, change?: Partial<BatchItem>) => Promise<void>;
      retryOrFail: (issue: ScheduledTaskIssue, change?: Partial<BatchItem>) => Promise<void>;
      /** The person was asked something: ending without a result is their refusal, not a failure to repeat. */
      asked: boolean;
    },
  ): Promise<void> {
    const { batch } = this.manifest;
    const text = outcome.text.trim();
    const preview = text.replace(/\s+/g, " ").slice(0, PREVIEW_CHARS) || null;
    const result = { preview, files: outcome.files };
    await this.store.saveAnswer(item.index, text);

    // A refusal matters only for what it left undone.
    const deniedFile = batch.output !== "answer" && outcome.files.length === 0
      && item.blockedOperations.some((entry) => entry.startsWith("write"));
    // Cut short after the files were ready: they are the result.
    const filesOnly = batch.output === "both" && !text && outcome.files.length > 0 && outcome.finishReason === "tool-calls";
    const missing = batch.output === "files" ? outcome.files.length === 0 : !text && !filesOnly;
    if (deniedFile || (missing && (item.blockedOperations.length > 0 || end.asked))) {
      const issue = { code: "operation_blocked", message: describeBlocked(item.denials ?? [], options.portuguese) };
      await this.update(item, { ...result, status: "blocked", error: issue, finishedAt: options.now() }, true);
      return this.countSameFailure(options, issue);
    }
    if (missing) {
      return await end.retryOrFail(batch.output === "files"
        ? { code: "no_files", message: "O modelo não gerou nenhum arquivo." }
        : { code: "empty_answer", message: "O modelo não respondeu." }, { sessionId: null });
    }

    if (!batch.editOriginals) {
      const after = await lstat(item.path).catch(() => null);
      if (!after || after.size !== item.bytes || Math.abs(after.mtimeMs - item.mtimeMs) >= SAME_TIME_MS) {
        return await end.fail({
          code: "original_changed",
          message: "O arquivo original mudou durante a execução, então o resultado pode não corresponder a ele.",
        }, result);
      }
    } else {
      const after = await lstat(item.path).catch(() => null);
      if (after) Object.assign(item, { bytes: after.size, mtimeMs: after.mtimeMs });
    }

    if (batch.output !== "files" && text) {
      const stem = item.name.split("/").at(-1)!.replace(/(.)\.[^.]*$/, "$1");
      try {
        const path = await writeNewFile(join(this.outputFolder(item), `${stem}.md`), `${text}\n`);
        result.files = [{ path, bytes: Buffer.byteLength(text) + 1 }, ...result.files];
      } catch (error) {
        return await end.fail({ code: "output_failed", message: error instanceof Error ? error.message : String(error) }, result);
      }
    }
    const warnings = [
      ...(outcome.finishReason === "length" ? ["output_limit"] : []),
      ...(filesOnly ? ["no_answer"] : []),
      ...(batch.output === "both" && outcome.files.length === 0 ? ["no_files"] : []),
    ];
    this.sameFailure = { key: "", count: 0 };
    await this.update(item, { ...result, warnings, status: "done", finishedAt: options.now() }, true);
    if (this.test) return;
    await this.registry.add(item);
    if (batch.moveProcessed) await this.moveToProcessed(item, options);
  }

  private async moveToProcessed(item: BatchItem, options: Pick<BatchRunOptions, "move">): Promise<void> {
    if (item.movedTo) return;
    try {
      const movedTo = await moveWithoutOverwrite(item.path, join(this.manifest.batch.processedDirectory, ...item.name.split("/")), {
        ...options.move,
        onTarget: (path) => this.update(item, { movingTo: path }, true),
      });
      await this.update(item, { movedTo, movingTo: null }, true);
    } catch {
      // The result is safe and the original is still in the source.
      await this.update(item, { movingTo: null, warnings: [...item.warnings, "not_moved"] }, true);
    }
  }

  /** Files finished before a crash may still be waiting to be moved. */
  async moveLeftovers(options: Pick<BatchRunOptions, "move">): Promise<void> {
    if (this.test || !this.manifest.batch.moveProcessed) return;
    for (const item of this.items) {
      if (item.status !== "done" || item.movedTo || item.warnings.includes("not_moved") || item.warnings.includes("returned")) continue;
      await this.registry.add(item);
      const info = await lstat(item.path).catch(() => null);
      if (info?.isFile() && info.size === item.bytes && Math.abs(info.mtimeMs - item.mtimeMs) < SAME_TIME_MS) {
        await this.moveToProcessed(item, options);
      }
    }
  }

  /** Undoes the moves of this execution. The other files are not touched. */
  async returnFiles(options: Pick<BatchRunOptions, "move">): Promise<{ returned: number; failed: number }> {
    let returned = 0;
    let failed = 0;
    for (const item of this.items) {
      if (!item.movedTo) continue;
      try {
        await moveWithoutOverwrite(item.movedTo, item.path, options.move);
        await rmdir(dirname(item.movedTo)).catch(() => undefined);
        await this.update(item, { movedTo: null, warnings: [...item.warnings, "returned"] }, true);
        returned += 1;
      } catch {
        failed += 1;
      }
    }
    return { returned, failed };
  }

  // -------------------------------------------------------------------------
  // Spreadsheet
  // -------------------------------------------------------------------------

  /** One row per file, reading one answer at a time. */
  async writeCsv(portuguese: boolean): Promise<string> {
    const header = portuguese ? ["Arquivo", "Situação", "Modelo", "Resposta"] : ["File", "Status", "Model", "Answer"];
    const labels: Record<ScheduledTaskBatchItem["status"], string> = portuguese
      ? { pending: "Restante", running: "Restante", waiting: "Restante", done: "Concluído", failed: "Falhou", blocked: "Bloqueado" }
      : { pending: "Remaining", running: "Remaining", waiting: "Remaining", done: "Done", failed: "Failed", blocked: "Blocked" };
    const items = this.items;
    const store = this.store;
    async function* rows(): AsyncIterable<string[]> {
      for (const item of items) {
        const answer = item.status === "done" ? await store.readAnswer(item.index) : null;
        const files = item.files.slice(0, MAX_CSV_PATHS).map((file) => file.path).join("\n");
        yield [
          item.name,
          hasResultWarning(item)
            ? portuguese ? "Concluído com aviso" : "Done with warning"
            : labels[item.status],
          item.model && item.status !== "pending" ? modelKey(item.model) : "",
          answer || (item.status === "done" ? files : item.error?.message ?? ""),
        ];
      }
    }
    const name = portuguese ? "resultado.csv" : "results.csv";
    await this.store.discardCsv();
    const path = await writeNewFile(join(this.manifest.outputDirectory, name), csvLines(rows(), header, portuguese));
    await this.store.rememberCsv(path);
    return path;
  }
}
