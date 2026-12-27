import { randomUUID } from "node:crypto";

import {
  automationScheduleSchema,
  missedAutomationOccurrences,
  nextAutomationOccurrence,
  previewAutomationSchedule,
} from "@openwork/automations/schedule";
import {
  isCloudHostedLocalModel,
  resolveProviderOriginWithDns,
} from "@openwork/provider-origin";
import type {
  ScheduledTask,
  ScheduledTaskDetail,
  ScheduledTaskIndicator,
  ScheduledTaskInput,
  ScheduledTaskList,
  ScheduledTaskMode,
  ScheduledTaskModel,
  ScheduledTaskOrigin,
  ScheduledTaskPolicy,
  ScheduledTaskPreview,
  ScheduledTaskResolution,
  ScheduledTaskRun,
  ScheduledTaskRunStatus,
  ScheduledTaskRunTrigger,
  ScheduledTaskSchedule,
  ScheduledTaskSettings,
  ScheduledTaskUpdate,
  ScheduledTaskView,
} from "@openwork/types/scheduled-tasks";

import { readAutonomyConfig } from "../autonomy-policy.js";
import { ApiError } from "../errors.js";
import { ExecutionJournal, ExecutionStore } from "../execution-journal.js";
import { ExecutionOrchestrator } from "../execution-orchestrator.js";
import type { WorkspaceInfo } from "../types.js";
import {
  ScheduledPromptExecutor,
  type EngineProvider,
  type ModelInspection,
  type ScheduledPromptExecutorOptions,
  type ScheduledTaskEngine,
} from "./executor.js";
import { modelKey, restrictPolicy, workspaceTaskPolicy } from "./policy.js";
import { ExecutionSlots } from "./slots.js";
import {
  DEFAULT_SCHEDULED_TASK_SETTINGS,
  normalizeSettings,
  type ScheduledTaskStore,
  type StoredRun,
  type StoredTask,
} from "./store.js";

/** Starting up to five minutes late still counts as on time. */
export const ON_TIME_TOLERANCE_MS = 5 * 60_000;
/** Three attempts in about five minutes before the fallback model takes over. */
export const MODEL_RETRY_DELAYS_MS: readonly number[] = [2 * 60_000, 3 * 60_000];
const TICK_INTERVAL_MS = 15_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const MAX_MISSED_RECORDS = 31;
const MAX_RESULT_CHARS = 50_000;
const MAX_LAST_RESULT_CHARS = 20_000;
const MAX_SUMMARY_CHARS = 600;
const BROWSER_SLOT = "\u0000browser";

const ACTIVE_STATUSES = new Set<ScheduledTaskRunStatus>(["queued", "running", "waiting"]);
const RESULT_STATUSES = new Set<ScheduledTaskRunStatus>(["succeeded", "warnings", "failed", "interrupted", "blocked", "cancelled"]);

export type ScheduledTaskEvent = {
  type: "finished" | "failed" | "attention";
  task: ScheduledTask;
  run: ScheduledTaskRun;
};

export type ScheduledTaskSchedulerOptions = {
  store: ScheduledTaskStore;
  workspaces: () => WorkspaceInfo[];
  /** False while the engine of the workspace cannot take work yet. */
  engineReady: (workspace: WorkspaceInfo) => boolean;
  engineFor: (workspace: WorkspaceInfo) => ScheduledTaskEngine;
  resolveHostnameOrigin: (hostname: string) => Promise<ScheduledTaskOrigin | null>;
  now?: () => number;
  sleep?: ScheduledPromptExecutorOptions["sleep"];
  retryDelaysMs?: readonly number[];
  turn?: Pick<ScheduledPromptExecutorOptions, "pollIntervalMs" | "turnTimeoutMs" | "idleTimeoutMs" | "retryTimeoutMs" | "startTimeoutMs">;
  log?: (level: "info" | "warn" | "error", message: string, details?: Record<string, unknown>) => void;
};

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function defaultLimit(origin: ScheduledTaskOrigin): number {
  return origin === "local" ? 1 : 4;
}

function taskName(name: string | undefined, prompt: string): string {
  const value = (name?.trim() || prompt.replace(/\s+/g, " ").trim());
  return value.length > 80 ? `${value.slice(0, 79).trimEnd()}…` : value;
}

function summarize(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  return value.length > MAX_SUMMARY_CHARS ? `${value.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…` : value;
}

function publicRun(run: StoredRun): ScheduledTaskRun {
  const { resultText: _resultText, ...rest } = run;
  return rest;
}

function runTime(run: ScheduledTaskRun): number {
  return run.startedAt ?? run.createdAt;
}

export class ScheduledTaskScheduler {
  private readonly now: () => number;
  private readonly slots = new ExecutionSlots();
  private readonly entries = new Map<string, StoredTask>();
  private readonly controllers = new Map<string, { controller: AbortController; cancelled: boolean; done: Promise<void> }>();
  private readonly listeners = new Set<(event: ScheduledTaskEvent) => void>();
  /** Last known origin per provider, used to report the concurrency in effect. */
  private readonly providerOrigins = new Map<string, ScheduledTaskOrigin>();
  private settings: ScheduledTaskSettings = { ...DEFAULT_SCHEDULED_TASK_SETTINGS };
  private loading: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticking: Promise<void> | null = null;
  private started = false;
  private reconciled = false;
  private purgedAt = 0;
  private stopping = false;

  constructor(private readonly options: ScheduledTaskSchedulerOptions) {
    this.now = options.now ?? Date.now;
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  start(): void {
    if (this.started || this.stopping) return;
    this.started = true;
    void this.loop();
  }

  private async loop(): Promise<void> {
    if (this.stopping) return;
    // Null while evaluating: `reschedule` must not start a second loop.
    this.timer = null;
    await this.tick().catch((error) => this.log("error", "Scheduled task tick failed.", error));
    if (this.stopping) return;
    const now = this.now();
    const next = [...this.entries.values()]
      .map((entry) => this.nextRunAt(entry))
      .filter((value): value is number => value !== null && value > now);
    const delay = Math.min(TICK_INTERVAL_MS, ...next.map((value) => value - now + 50));
    this.timer = setTimeout(() => void this.loop(), Math.max(250, delay));
    this.timer.unref?.();
  }

  /** Re-evaluates every schedule now, for example when the computer wakes up. */
  async tick(): Promise<void> {
    if (this.stopping) return;
    this.ticking ??= this.evaluateAll().finally(() => {
      this.ticking = null;
    });
    await this.ticking;
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.ticking?.catch(() => undefined);
    const saves: Promise<void>[] = [];
    for (const entry of this.entries.values()) {
      if (this.interruptActiveRuns(entry)) saves.push(this.options.store.saveTask(entry));
    }
    const running = [...this.controllers.values()];
    for (const active of running) active.controller.abort();
    await Promise.allSettled(saves);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(running.map((active) => active.done)),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, 1_500); }),
    ]);
    clearTimeout(timer);
    if (this.reconciled) await this.options.store.releaseLock();
  }

  onEvent(listener: (event: ScheduledTaskEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Active tasks that will not run while Rocket is closed. */
  async quitSummary(): Promise<{ locale: string; tasks: Array<{ name: string; nextRunAt: number | null; running: boolean }> }> {
    await this.ready();
    const tasks = this.visibleEntries()
      .filter((entry) => entry.task.state === "active" || this.activeRun(entry))
      .map((entry) => ({
        name: entry.task.name,
        nextRunAt: this.nextRunAt(entry),
        running: Boolean(this.activeRun(entry)),
      }))
      .filter((task) => task.running || task.nextRunAt !== null)
      .sort((left, right) => (left.nextRunAt ?? 0) - (right.nextRunAt ?? 0));
    return { locale: this.settings.locale, tasks };
  }

  getSettings(): ScheduledTaskSettings {
    return structuredClone(this.settings);
  }

  private ready(): Promise<void> {
    this.loading ??= (async () => {
      this.settings = await this.options.store.loadSettings();
      for (const entry of await this.options.store.loadTasks()) this.entries.set(entry.task.id, entry);
    })();
    return this.loading;
  }

  // -------------------------------------------------------------------------
  // Clock
  // -------------------------------------------------------------------------

  private async evaluateAll(): Promise<void> {
    await this.ready();
    if (!await this.options.store.acquireLock()) return;
    if (!this.reconciled) {
      this.reconciled = true;
      // Runs left active by a previous process never finished.
      for (const entry of this.entries.values()) {
        if (this.interruptActiveRuns(entry)) await this.options.store.saveTask(entry);
      }
    }
    for (const entry of [...this.entries.values()]) {
      if (this.stopping) return;
      const workspace = this.workspace(entry);
      if (!workspace || !this.options.engineReady(workspace)) continue;
      try {
        await this.evaluate(entry);
      } catch (error) {
        this.log("error", `Scheduled task ${entry.task.id} could not be evaluated.`, error);
      }
    }
    await this.purge();
  }

  private async evaluate(entry: StoredTask): Promise<void> {
    const { task } = entry;
    if (task.state !== "active") return;
    const now = this.now();
    const missed = missedAutomationOccurrences(task.schedule, {
      after: entry.cursor,
      now,
      limit: MAX_MISSED_RECORDS,
    });
    let launch: { trigger: ScheduledTaskRunTrigger; scheduledFor: number } | null = null;
    let changed = false;

    const latest = missed.at(-1);
    if (latest !== undefined) {
      changed = true;
      entry.cursor = now;
      const late = now - latest > ON_TIME_TOLERANCE_MS;
      for (const occurrence of missed.slice(0, -1)) this.record(entry, "missed", occurrence);
      const previous = task.pending;
      if (!late || task.runLateWithoutAsking) {
        // A regular run answers an older question; a postponed run was already
        // promised to the person and stays.
        if (previous && previous.postponedUntil === null) this.dropPending(entry);
        launch = { trigger: late ? "late" : "scheduled", scheduledFor: latest };
      } else {
        const missedCount = missed.length + (previous?.kind === "missed" ? previous.missedCount : 0);
        this.dropPending(entry);
        task.pending = {
          kind: "missed",
          scheduledFor: latest,
          missedCount,
          runId: null,
          postponedUntil: null,
          createdAt: now,
        };
      }
    }

    const pending = task.pending;
    if (!launch && pending?.postponedUntil && pending.postponedUntil <= now) {
      changed = true;
      if (now - pending.postponedUntil <= ON_TIME_TOLERANCE_MS || task.runLateWithoutAsking) {
        launch = { trigger: "postponed", scheduledFor: pending.scheduledFor };
        task.pending = null;
      } else {
        // The new time was lost too: ask again.
        task.pending = { ...pending, scheduledFor: pending.postponedUntil, postponedUntil: null, createdAt: now };
      }
    }

    if (!launch) {
      if (changed) {
        this.settle(entry);
        await this.save(entry);
      }
      return;
    }
    if (this.activeRun(entry)) {
      const run = this.record(entry, "skipped", launch.scheduledFor);
      run.trigger = launch.trigger;
      run.error = { code: "previous_running", message: "A execução anterior ainda estava em andamento." };
      this.settle(entry);
      await this.save(entry);
      return;
    }
    await this.launch(entry, launch.trigger, launch.scheduledFor);
  }

  /** Removes an unanswered question, keeping its time in the history. */
  private dropPending(entry: StoredTask): void {
    const pending = entry.task.pending;
    if (!pending) return;
    if (pending.kind === "missed") this.record(entry, "missed", pending.scheduledFor);
    else this.markSeen(entry, pending.runId);
    entry.task.pending = null;
  }

  private markSeen(entry: StoredTask, runId: string | null): void {
    for (const run of entry.runs) if (runId === null || run.id === runId) run.seen = true;
  }

  private newRun(entry: StoredTask, status: ScheduledTaskRunStatus, trigger: ScheduledTaskRunTrigger, scheduledFor: number | null): StoredRun {
    const now = this.now();
    const run: StoredRun = {
      id: `run_${now.toString(36)}_${randomUUID().slice(0, 8)}`,
      taskId: entry.task.id,
      trigger,
      scheduledFor,
      status,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      sessionId: null,
      executionId: null,
      model: null,
      fallback: null,
      attempts: 0,
      summary: null,
      files: [],
      blockedOperations: [],
      warnings: [],
      error: null,
      seen: false,
      resultText: null,
    };
    entry.runs.push(run);
    return run;
  }

  private record(entry: StoredTask, status: "missed" | "skipped", scheduledFor: number): StoredRun {
    const run = this.newRun(entry, status, "scheduled", scheduledFor);
    run.createdAt = scheduledFor;
    run.finishedAt = this.now();
    run.seen = true;
    return run;
  }

  private interruptActiveRuns(entry: StoredTask): boolean {
    let interrupted = false;
    for (const run of entry.runs) {
      if (!ACTIVE_STATUSES.has(run.status)) continue;
      interrupted = true;
      run.status = "interrupted";
      run.finishedAt = this.now();
      run.error = { code: "interrupted", message: "O Rocket foi encerrado durante a execução." };
      if (entry.task.state === "paused") continue;
      this.dropPending(entry);
      entry.task.state = "active";
      entry.task.pending = {
        kind: "interrupted",
        scheduledFor: run.scheduledFor ?? run.startedAt ?? run.createdAt,
        missedCount: 0,
        runId: run.id,
        postponedUntil: null,
        createdAt: this.now(),
      };
    }
    return interrupted;
  }

  /** A single-run task ends once nothing else can happen. */
  private settle(entry: StoredTask): void {
    const { task } = entry;
    if (task.state !== "active" || task.pending || this.activeRun(entry)) return;
    if (task.schedule.kind === "once" && task.schedule.at <= entry.cursor) task.state = "completed";
  }

  private async purge(): Promise<void> {
    if (this.now() - this.purgedAt < 60 * 60_000) return;
    this.purgedAt = this.now();
    for (const entry of this.entries.values()) {
      const workspace = this.workspace(entry);
      if (!workspace) continue;
      const oldest = Math.min(...entry.runs.map((run) => run.createdAt));
      if (!Number.isFinite(oldest) || this.now() - oldest < DAY_MS) continue;
      const { retentionDays } = await readAutonomyConfig(workspace.path);
      if (retentionDays <= 0) continue;
      const cutoff = this.now() - retentionDays * DAY_MS;
      // The latest result feeds "include the last result" and the duration
      // shown in questions, so it outlives the retention window.
      const latest = this.lastRun(entry)?.id;
      const removed = entry.runs.filter((run) =>
        run.createdAt < cutoff && run.id !== latest && !ACTIVE_STATUSES.has(run.status) && run.id !== entry.task.pending?.runId);
      if (removed.length === 0) continue;
      entry.runs = entry.runs.filter((run) => !removed.includes(run));
      await this.save(entry);
      const store = new ExecutionStore(workspace.path);
      for (const run of removed) if (run.executionId) await store.remove(run.executionId).catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  private async launch(entry: StoredTask, trigger: ScheduledTaskRunTrigger, scheduledFor: number | null): Promise<StoredRun> {
    const run = this.newRun(entry, "queued", trigger, scheduledFor);
    // Persisted before anything starts: a crash from here on is an
    // interruption the person decides about, never a silent second run.
    await this.save(entry);
    const controller = new AbortController();
    const active = { controller, cancelled: false, done: Promise.resolve() };
    this.controllers.set(run.id, active);
    active.done = this.execute(entry, run, controller.signal)
      .catch((error) => {
        run.status = "failed";
        run.error = { code: "execution_failed", message: error instanceof Error ? error.message : String(error) };
      })
      .then(async () => {
        this.controllers.delete(run.id);
        await this.finish(entry, run, active.cancelled);
      })
      .catch((error) => this.log("error", `Scheduled run ${run.id} could not be finalized.`, error));
    return run;
  }

  private async execute(entry: StoredTask, run: StoredRun, signal: AbortSignal): Promise<void> {
    const { task } = entry;
    const workspace = this.workspace(entry);
    if (!workspace) return this.block(run, "workspace_missing", "O workspace da tarefa não está mais disponível.");
    const engine = this.options.engineFor(workspace);
    let session: Awaited<ReturnType<ScheduledTaskEngine["session"]>>;
    try {
      session = await engine.session(task.sessionId);
    } catch (error) {
      // The executor retries the engine; the session is checked again there.
      this.log("warn", `Could not read the session of scheduled task ${task.id}.`, error);
      session = { id: task.sessionId, parentID: null, archived: false };
    }
    if (!session || session.archived) {
      task.state = "paused";
      return this.block(
        run,
        session ? "session_archived" : "session_missing",
        session ? "A sessão da tarefa está arquivada." : "A sessão da tarefa foi excluída.",
      );
    }

    const policy = restrictPolicy(
      task.policy,
      workspaceTaskPolicy(await readAutonomyConfig(workspace.path), task.mode, workspace.path),
    );
    if (policy.allowedDirectories.length === 0) {
      return this.block(run, "policy_restricted", "A política do workspace não autoriza nenhuma pasta para esta tarefa.");
    }

    const executor = new ScheduledPromptExecutor({
      engine,
      workspaceRoot: workspace.path,
      parentSessionId: task.sessionId,
      sessionTitle: `${task.name} · ${this.formatTime(run.scheduledFor ?? run.createdAt, task.schedule.timezone)}`,
      model: task.model,
      fallbackModel: task.fallbackModel,
      inspectModel: (model) => this.inspectModel(engine, task, model),
      acquireSlot: async (model, origin, slotSignal) => {
        // The browser comes first: whoever holds a provider slot never waits
        // for another resource, so runs cannot block each other in a cycle.
        const releaseBrowser = task.usesBrowser
          ? await this.slots.acquire(BROWSER_SLOT, () => 1, slotSignal)
          : null;
        try {
          const release = await this.slots.acquire(
            model.providerID,
            () => this.limitFor(model.providerID, origin),
            slotSignal,
          );
          run.status = "running";
          run.startedAt ??= this.now();
          void this.save(entry).catch(() => undefined);
          return () => {
            release();
            releaseBrowser?.();
          };
        } catch (error) {
          releaseBrowser?.();
          throw error;
        }
      },
      sleep: this.options.sleep ?? abortableSleep,
      retryDelaysMs: this.options.retryDelaysMs ?? MODEL_RETRY_DELAYS_MS,
      onModel: (model) => { run.model = model; },
      onFallback: (reason) => {
        run.fallback = { ...reason, at: this.now() };
        void this.save(entry).catch(() => undefined);
      },
      onAttempt: () => { run.attempts += 1; },
      onSession: (sessionId) => {
        run.sessionId = sessionId;
        void this.save(entry).catch(() => undefined);
      },
      onWaiting: (waiting) => {
        if (this.stopping || !ACTIVE_STATUSES.has(run.status)) return;
        run.status = waiting ? "waiting" : "running";
        void this.save(entry).catch(() => undefined);
        if (waiting) this.emit("attention", entry, run);
      },
      ...this.options.turn,
    });

    const orchestrator = new ExecutionOrchestrator({
      workspaceRoot: workspace.path,
      workspaceId: workspace.id,
      executor,
      planner: {
        plan: async () => [{ id: "task-1", title: task.name, prompt: this.prompt(entry, run) }],
      },
    });
    const record = await orchestrator.create({
      workspaceId: workspace.id,
      name: task.name,
      prompt: task.prompt,
      mode: task.mode,
      model: task.model,
      operations: policy.operations,
      allowedDirectories: policy.allowedDirectories,
      artifactTypes: policy.artifactTypes,
      allowedCommands: policy.allowedCommands,
      allowQuestions: policy.allowQuestions,
      onUnauthorized: task.mode === "fully" ? "block" : "ask",
      maxAttempts: 1,
      maxConcurrency: 1,
    });
    run.executionId = record.id;
    const cancel = () => void orchestrator.cancel(record.id).catch(() => undefined);
    signal.addEventListener("abort", cancel, { once: true });
    let finished;
    try {
      if (signal.aborted) return;
      finished = await orchestrator.start(record.id);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    if (signal.aborted || this.stopping) return;

    const journal = await new ExecutionJournal(workspace.path, record.id).read(5_000);
    for (const item of journal) {
      const data = item.data && typeof item.data === "object" ? item.data as Record<string, unknown> : {};
      if (item.type === "permission.decision" && data.decision === "deny" && typeof data.operation === "string") {
        const target = Array.isArray(data.paths) && typeof data.paths[0] === "string" ? `: ${data.paths[0]}` : "";
        const label = `${data.operation}${target}`;
        if (!run.blockedOperations.includes(label) && run.blockedOperations.length < 50) run.blockedOperations.push(label);
      }
      if (item.type === "tool.started" && typeof data.tool === "string" && /(?:^|_)browser_/.test(data.tool)) {
        // Learned from use: from now on it takes turns with other browser tasks.
        task.usesBrowser = true;
      }
    }

    if (executor.outcome) {
      const { outcome } = executor;
      run.resultText = outcome.text.slice(0, MAX_RESULT_CHARS);
      run.summary = summarize(outcome.text);
      run.files = outcome.files;
      if (outcome.finishReason === "length") run.warnings.push("output_limit");
      run.status = run.blockedOperations.length || run.warnings.length ? "warnings" : "succeeded";
      return;
    }
    if (executor.error?.kind === "blocked") {
      return this.block(run, executor.error.issue.code, executor.error.issue.message);
    }
    run.status = "failed";
    run.error = executor.error?.issue
      ?? { code: "execution_failed", message: finished.tasks[0]?.error ?? finished.error ?? "A execução falhou." };
  }

  private block(run: StoredRun, code: string, message: string): void {
    run.status = "blocked";
    run.error = { code, message };
  }

  private async finish(entry: StoredTask, run: StoredRun, cancelled: boolean): Promise<void> {
    // stop() already recorded the interruption.
    if (this.stopping) return;
    run.finishedAt = this.now();
    if (cancelled) {
      run.status = "cancelled";
      run.seen = true;
    }
    const { task } = entry;
    if (run.status === "blocked" && run.error) task.attention = { ...run.error, at: this.now() };
    else if (run.status === "succeeded" || run.status === "warnings") task.attention = null;
    if (!this.entries.has(task.id)) return;
    this.settle(entry);
    await this.save(entry);
    if (run.status === "blocked") this.emit("attention", entry, run);
    else if (run.status === "failed") this.emit("failed", entry, run);
    else if (run.status === "succeeded" || run.status === "warnings") this.emit("finished", entry, run);
  }

  private prompt(entry: StoredTask, run: StoredRun): string {
    const { task } = entry;
    if (!task.includeLastResult) return task.prompt;
    const previous = entry.runs
      .filter((candidate) => candidate.id !== run.id && candidate.resultText
        && (candidate.status === "succeeded" || candidate.status === "warnings"))
      .sort((left, right) => runTime(right) - runTime(left))[0];
    if (!previous?.resultText) return task.prompt;
    const english = !this.settings.locale.toLowerCase().startsWith("pt");
    const time = this.formatTime(runTime(previous), task.schedule.timezone);
    return [
      task.prompt,
      "",
      "---",
      english
        ? `Result of the previous run (${time}), for reference only:`
        : `Resultado da execução anterior (${time}), apenas para referência:`,
      "",
      previous.resultText.slice(0, MAX_LAST_RESULT_CHARS),
    ].join("\n");
  }

  private formatTime(timestamp: number, timezone: string): string {
    try {
      return new Intl.DateTimeFormat(this.settings.locale, {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: timezone,
      }).format(new Date(timestamp));
    } catch {
      return new Date(timestamp).toISOString();
    }
  }

  private emit(type: ScheduledTaskEvent["type"], entry: StoredTask, run: StoredRun): void {
    const event = { type, task: structuredClone(entry.task), run: structuredClone(publicRun(run)) };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.log("warn", "A scheduled task listener failed.", error);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Models and external cloud
  // -------------------------------------------------------------------------

  private limitFor(providerID: string, origin: ScheduledTaskOrigin): number {
    return this.settings.providerConcurrency[providerID] ?? defaultLimit(origin);
  }

  private externalAllowed(): boolean {
    // Unknown policy means the interface never reported it: block.
    return this.settings.externalProviderPolicy === "allow" || this.settings.externalProviderPolicy === "follow";
  }

  private async originOf(model: ScheduledTaskModel, provider: EngineProvider | undefined): Promise<ScheduledTaskOrigin> {
    const origin = await resolveProviderOriginWithDns(
      { providerId: model.providerID, providerName: provider?.name, baseUrl: provider?.baseUrl },
      this.options.resolveHostnameOrigin,
    ).catch((): ScheduledTaskOrigin => "external");
    const effective = isCloudHostedLocalModel(model.modelID) ? "external" : origin;
    this.providerOrigins.set(model.providerID, origin);
    return effective;
  }

  private async inspectModel(
    engine: ScheduledTaskEngine,
    task: ScheduledTask,
    model: ScheduledTaskModel,
  ): Promise<ModelInspection> {
    let providers: EngineProvider[];
    try {
      providers = await engine.providers();
    } catch (error) {
      return { kind: "engine_error", message: error instanceof Error ? error.message : String(error) };
    }
    const provider = providers.find((candidate) => candidate.id === model.providerID);
    if (!provider) {
      return { kind: "unavailable", code: "model_removed", message: `O provedor ${model.providerID} não está mais configurado.` };
    }
    const origin = await this.originOf(model, provider);
    if (origin === "external") {
      if (!this.externalAllowed()) {
        return {
          kind: "blocked",
          origin,
          issue: { code: "external_blocked", message: `A política de nuvem externa bloqueia ${modelKey(model)}.` },
        };
      }
      if (!task.externalConsent.includes(modelKey(model))) {
        return {
          kind: "blocked",
          origin,
          issue: {
            code: "external_consent_required",
            message: `${modelKey(model)} agora é um modelo de nuvem externa e o envio não foi confirmado para esta tarefa.`,
          },
        };
      }
    }
    if (!provider.connected) {
      return { kind: "unavailable", code: "credential_rejected", message: `O provedor ${provider.name} não está conectado.` };
    }
    if (!provider.models.includes(model.modelID)) {
      return { kind: "unavailable", code: "model_removed", message: `O modelo ${modelKey(model)} não está mais disponível.` };
    }
    return { kind: "ok", origin };
  }

  private async describeModel(engine: ScheduledTaskEngine, model: ScheduledTaskModel): Promise<{ origin: ScheduledTaskOrigin; available: boolean }> {
    const providers = await engine.providers();
    const provider = providers.find((candidate) => candidate.id === model.providerID);
    return {
      origin: await this.originOf(model, provider),
      available: Boolean(provider?.connected && provider.models.includes(model.modelID)),
    };
  }

  // -------------------------------------------------------------------------
  // API
  // -------------------------------------------------------------------------

  private workspace(entry: StoredTask): WorkspaceInfo | null {
    return this.options.workspaces().find((workspace) =>
      workspace.id === entry.task.workspaceId && workspace.workspaceType !== "remote") ?? null;
  }

  private visibleEntries(): StoredTask[] {
    return [...this.entries.values()].filter((entry) => this.workspace(entry));
  }

  private activeRun(entry: StoredTask): StoredRun | null {
    return entry.runs.find((run) => ACTIVE_STATUSES.has(run.status)) ?? null;
  }

  /** True while a scheduled run is using the conversation. */
  isActiveRunSession(sessionId: string): boolean {
    return [...this.entries.values()].some((entry) => this.activeRun(entry)?.sessionId === sessionId);
  }

  private lastRun(entry: StoredTask): StoredRun | null {
    return entry.runs
      .filter((run) => RESULT_STATUSES.has(run.status))
      .sort((left, right) => runTime(right) - runTime(left))[0] ?? null;
  }

  private nextRunAt(entry: StoredTask): number | null {
    const { task } = entry;
    if (task.state !== "active") return null;
    const next = nextAutomationOccurrence(task.schedule, Math.max(entry.cursor, this.now()));
    const postponed = task.pending?.postponedUntil ?? null;
    if (next === null) return postponed;
    return postponed === null ? next : Math.min(next, postponed);
  }

  private indicator(entry: StoredTask): ScheduledTaskIndicator {
    const { task } = entry;
    const active = this.activeRun(entry);
    if (active?.status === "waiting") return "attention";
    if (active) return "running";
    if (task.pending && task.pending.postponedUntil === null) return "attention";
    if (task.attention) return "attention";
    const last = this.lastRun(entry);
    if (last && !last.seen) return last.status === "succeeded" || last.status === "warnings" ? "result" : "failed";
    if (task.state === "paused") return "paused";
    return task.state === "completed" ? null : "scheduled";
  }

  private view(entry: StoredTask): ScheduledTaskView {
    const workspace = this.workspace(entry);
    const active = this.activeRun(entry);
    const last = this.lastRun(entry);
    const measured = entry.runs
      .filter((run) => (run.status === "succeeded" || run.status === "warnings") && run.startedAt !== null && run.finishedAt !== null)
      .sort((left, right) => runTime(right) - runTime(left))[0];
    return {
      ...structuredClone(entry.task),
      workspaceName: workspace?.displayName?.trim() || workspace?.name || "",
      nextRunAt: this.nextRunAt(entry),
      indicator: this.indicator(entry),
      activeRun: active ? structuredClone(publicRun(active)) : null,
      lastRun: last ? structuredClone(publicRun(last)) : null,
      lastDurationMs: measured ? measured.finishedAt! - measured.startedAt! : null,
    };
  }

  private async save(entry: StoredTask): Promise<void> {
    if (!this.entries.has(entry.task.id)) return;
    await this.options.store.saveTask(entry);
  }

  private require(workspaceId: string, taskId: string): StoredTask {
    const entry = this.entries.get(taskId);
    if (!entry || entry.task.workspaceId !== workspaceId) {
      throw new ApiError(404, "scheduled_task_not_found", "Scheduled task not found");
    }
    return entry;
  }

  async list(workspaceId?: string): Promise<ScheduledTaskList> {
    await this.ready();
    const entries = this.visibleEntries().filter((entry) => !workspaceId || entry.task.workspaceId === workspaceId);
    const providers = new Set(entries.flatMap(({ task }) =>
      [task.model.providerID, ...(task.fallbackModel ? [task.fallbackModel.providerID] : [])]));
    return {
      tasks: entries
        .map((entry) => this.view(entry))
        .sort((left, right) => (left.nextRunAt ?? Infinity) - (right.nextRunAt ?? Infinity) || left.name.localeCompare(right.name)),
      settings: this.getSettings(),
      providers: await Promise.all([...providers].sort().map(async (providerID) => {
        const origin = this.providerOrigins.get(providerID) ?? await this.lookupOrigin(entries, providerID);
        return { providerID, origin, limit: this.limitFor(providerID, origin), defaultLimit: defaultLimit(origin) };
      })),
    };
  }

  private async lookupOrigin(entries: StoredTask[], providerID: string): Promise<ScheduledTaskOrigin> {
    const entry = entries.find(({ task }) =>
      task.model.providerID === providerID || task.fallbackModel?.providerID === providerID);
    const workspace = entry && this.workspace(entry);
    if (!workspace || !this.options.engineReady(workspace)) return "external";
    try {
      const providers = await this.options.engineFor(workspace).providers();
      await this.originOf({ providerID, modelID: "" }, providers.find((provider) => provider.id === providerID));
      return this.providerOrigins.get(providerID) ?? "external";
    } catch {
      return "external";
    }
  }

  async detail(workspaceId: string, taskId: string): Promise<ScheduledTaskDetail> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    return {
      task: this.view(entry),
      runs: [...entry.runs]
        .sort((left, right) => runTime(right) - runTime(left))
        .map((run) => structuredClone(publicRun(run))),
    };
  }

  async updateSettings(input: unknown): Promise<ScheduledTaskSettings> {
    await this.ready();
    this.settings = normalizeSettings(input, this.settings);
    await this.options.store.saveSettings(this.settings);
    this.slots.drain();
    return this.getSettings();
  }

  private parseSchedule(value: unknown): ScheduledTaskSchedule {
    const parsed = automationScheduleSchema.safeParse(value);
    if (!parsed.success) {
      throw new ApiError(400, "scheduled_task_invalid_schedule", "The schedule is not valid", parsed.error.issues);
    }
    return parsed.data;
  }

  async preview(workspace: WorkspaceInfo, input: {
    schedule: unknown;
    model: ScheduledTaskModel | null;
    fallbackModel: ScheduledTaskModel | null;
    mode: ScheduledTaskMode;
  }): Promise<ScheduledTaskPreview> {
    await this.ready();
    const schedule = this.parseSchedule(input.schedule);
    const { occurrences, warnings } = previewAutomationSchedule(schedule, { generatedAt: this.now() });
    const engine = this.options.engineFor(workspace);
    const model = input.model ? await this.describeModel(engine, input.model) : null;
    const fallbackModel = input.fallbackModel ? await this.describeModel(engine, input.fallbackModel) : null;
    return {
      occurrences,
      warnings,
      policy: workspaceTaskPolicy(await readAutonomyConfig(workspace.path), input.mode, workspace.path),
      externalAllowed: this.externalAllowed(),
      model,
      fallbackModel,
      requiresModelConsent: model?.origin === "external",
      requiresFallbackConsent: fallbackModel?.origin === "external" && model?.origin !== "external",
    };
  }

  /** Validates models and consent. Returns the confirmed external models. */
  private async approveModels(
    workspace: WorkspaceInfo,
    model: ScheduledTaskModel,
    fallback: ScheduledTaskModel | null,
    consent: { model: boolean; fallback: boolean; previous: string[] },
  ): Promise<string[]> {
    if (fallback && modelKey(fallback) === modelKey(model)) {
      throw new ApiError(400, "scheduled_task_same_fallback", "The fallback model must differ from the main model");
    }
    const engine = this.options.engineFor(workspace);
    const main = await this.describeModel(engine, model);
    const reserve = fallback ? await this.describeModel(engine, fallback) : null;
    const confirmed: string[] = [];
    const check = (candidate: ScheduledTaskModel, target: "model" | "fallback", accepted: boolean) => {
      if (!this.externalAllowed()) {
        throw new ApiError(400, "scheduled_task_external_blocked", "The external cloud policy blocks this model", {
          target,
          model: modelKey(candidate),
        });
      }
      if (!accepted && !consent.previous.includes(modelKey(candidate))) {
        throw new ApiError(400, "scheduled_task_external_consent_required", "Sending data to an external cloud must be confirmed", {
          target,
          model: modelKey(candidate),
        });
      }
      confirmed.push(modelKey(candidate));
    };
    if (main.origin === "external") check(model, "model", consent.model);
    if (fallback && reserve?.origin === "external") {
      check(fallback, "fallback", consent.fallback || (main.origin === "external" && consent.model));
    }
    return confirmed;
  }

  async create(workspace: WorkspaceInfo, input: ScheduledTaskInput): Promise<ScheduledTaskView> {
    await this.ready();
    const prompt = input.prompt.trim();
    if (!prompt) throw new ApiError(400, "scheduled_task_prompt_required", "The task prompt is required");
    if (workspace.workspaceType === "remote") {
      throw new ApiError(400, "scheduled_task_local_only", "Scheduled tasks run only in local workspaces");
    }
    const schedule = this.parseSchedule(input.schedule);
    this.assertFuture(schedule);
    const session = await this.options.engineFor(workspace).session(input.sessionId);
    if (!session) throw new ApiError(404, "session_not_found", "Session not found");
    if (session.parentID) throw new ApiError(400, "scheduled_task_child_session", "A task cannot be attached to a child session");
    const fallbackModel = input.fallbackModel ?? null;
    const externalConsent = await this.approveModels(workspace, input.model, fallbackModel, {
      model: input.confirmExternalModel === true,
      fallback: input.confirmExternalFallback === true,
      previous: [],
    });
    const mode = input.mode ?? "fully";
    const policy = await this.approvedPolicy(workspace, mode, input.policy);
    // Checked last, with no await before the insertion: one task per session.
    if ([...this.entries.values()].some(({ task }) => task.workspaceId === workspace.id && task.sessionId === input.sessionId)) {
      throw new ApiError(409, "scheduled_task_exists", "This session already has a scheduled task");
    }
    const now = this.now();
    const entry: StoredTask = {
      version: 1,
      cursor: now,
      runs: [],
      task: {
        id: `tsk_${now.toString(36)}_${randomUUID().slice(0, 8)}`,
        workspaceId: workspace.id,
        sessionId: input.sessionId,
        name: taskName(input.name, prompt),
        prompt,
        schedule,
        model: input.model,
        fallbackModel,
        mode,
        policy,
        includeLastResult: input.includeLastResult === true,
        notifications: input.notifications ?? "all",
        runLateWithoutAsking: input.runLateWithoutAsking === true,
        usesBrowser: input.usesBrowser === true,
        externalConsent,
        state: "active",
        createdAt: now,
        updatedAt: now,
        pending: null,
        attention: null,
      },
    };
    this.entries.set(entry.task.id, entry);
    try {
      await this.save(entry);
    } catch (error) {
      this.entries.delete(entry.task.id);
      throw error;
    }
    this.reschedule();
    return this.view(entry);
  }

  private async approvedPolicy(
    workspace: WorkspaceInfo,
    mode: ScheduledTaskMode,
    shown: ScheduledTaskPolicy | undefined,
  ): Promise<ScheduledTaskPolicy> {
    const current = workspaceTaskPolicy(await readAutonomyConfig(workspace.path), mode, workspace.path);
    return shown ? restrictPolicy(shown, current) : current;
  }

  private assertFuture(schedule: ScheduledTaskSchedule): void {
    if (nextAutomationOccurrence(schedule, this.now()) === null) {
      throw new ApiError(400, "scheduled_task_in_the_past", "The schedule has no future occurrence");
    }
  }

  async update(workspace: WorkspaceInfo, taskId: string, input: ScheduledTaskUpdate): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspace.id, taskId);
    const { task } = entry;
    const prompt = input.prompt === undefined ? task.prompt : input.prompt.trim();
    if (!prompt) throw new ApiError(400, "scheduled_task_prompt_required", "The task prompt is required");
    const schedule = input.schedule === undefined ? task.schedule : this.parseSchedule(input.schedule);
    const scheduleChanged = JSON.stringify(schedule) !== JSON.stringify(task.schedule);
    if (scheduleChanged) this.assertFuture(schedule);
    const model = input.model ?? task.model;
    const fallbackModel = input.fallbackModel === undefined ? task.fallbackModel : input.fallbackModel;
    const externalConsent = await this.approveModels(workspace, model, fallbackModel, {
      model: input.confirmExternalModel === true,
      fallback: input.confirmExternalFallback === true,
      previous: task.externalConsent,
    });
    const mode = input.mode ?? task.mode;
    // Saving what the dialog showed renews the approval; without it the
    // approval already given stays as it is.
    const policy = input.policy ? await this.approvedPolicy(workspace, mode, input.policy) : task.policy;
    const now = this.now();
    Object.assign(task, {
      name: input.name === undefined ? task.name : taskName(input.name, prompt),
      prompt,
      schedule,
      model,
      fallbackModel,
      mode,
      policy,
      externalConsent,
      includeLastResult: input.includeLastResult ?? task.includeLastResult,
      notifications: input.notifications ?? task.notifications,
      runLateWithoutAsking: input.runLateWithoutAsking ?? task.runLateWithoutAsking,
      usesBrowser: input.usesBrowser ?? task.usesBrowser,
      attention: null,
      updatedAt: now,
    } satisfies Partial<ScheduledTask>);
    if (scheduleChanged) {
      this.dropPending(entry);
      entry.cursor = now;
      if (task.state === "completed") task.state = "active";
    }
    await this.save(entry);
    this.reschedule();
    return this.view(entry);
  }

  async pause(workspaceId: string, taskId: string): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    if (entry.task.state === "active") {
      this.dropPending(entry);
      entry.task.state = "paused";
      entry.task.updatedAt = this.now();
      await this.save(entry);
    }
    return this.view(entry);
  }

  async resume(workspaceId: string, taskId: string): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    if (entry.task.state === "paused") {
      this.assertFuture(entry.task.schedule);
      entry.task.state = "active";
      entry.task.attention = null;
      entry.task.updatedAt = this.now();
      // Times that passed while paused were not missed.
      entry.cursor = this.now();
      await this.save(entry);
      this.reschedule();
    }
    return this.view(entry);
  }

  async remove(workspaceId: string, taskId: string): Promise<void> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    this.entries.delete(taskId);
    const active = this.activeRun(entry);
    const running = active && this.controllers.get(active.id);
    if (running) {
      running.cancelled = true;
      running.controller.abort();
    }
    await this.options.store.removeTask(taskId);
  }

  async runNow(workspaceId: string, taskId: string): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    this.assertIdle(entry);
    const pending = entry.task.pending;
    entry.task.pending = null;
    if (pending) this.markSeen(entry, pending.runId);
    await this.launch(entry, pending ? "late" : "manual", pending?.scheduledFor ?? null);
    return this.view(entry);
  }

  private assertIdle(entry: StoredTask): void {
    if (this.stopping) throw new ApiError(503, "scheduled_task_stopping", "Rocket is shutting down");
    if (this.activeRun(entry)) {
      throw new ApiError(409, "scheduled_task_running", "The task is already running");
    }
  }

  async cancel(workspaceId: string, taskId: string): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    const active = this.activeRun(entry);
    const running = active && this.controllers.get(active.id);
    if (running) {
      running.cancelled = true;
      running.controller.abort();
      await running.done;
    }
    return this.view(entry);
  }

  async resolvePending(workspaceId: string, taskId: string, resolution: ScheduledTaskResolution): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    const pending = entry.task.pending;
    if (!pending) throw new ApiError(409, "scheduled_task_nothing_pending", "The task has no pending execution");
    if (resolution.action === "run") return await this.runNow(workspaceId, taskId);
    if (resolution.action === "postpone") {
      if (!Number.isFinite(resolution.until) || resolution.until <= this.now()) {
        throw new ApiError(400, "scheduled_task_in_the_past", "Choose a future time");
      }
      entry.task.pending = { ...pending, postponedUntil: Math.floor(resolution.until) };
    } else {
      if (pending.kind === "missed") {
        const run = this.record(entry, "skipped", pending.scheduledFor);
        run.error = { code: "skipped_by_person", message: "Horário pulado." };
      }
      this.markSeen(entry, pending.runId);
      entry.task.pending = null;
      this.settle(entry);
    }
    await this.save(entry);
    this.reschedule();
    return this.view(entry);
  }

  /** Called when the person opens a result. Without `runId`, all of them. */
  async see(workspaceId: string, taskId: string, runId: string | null): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    const unseen = entry.runs.some((run) => !run.seen && !ACTIVE_STATUSES.has(run.status) && (!runId || run.id === runId));
    if (unseen) {
      for (const run of entry.runs) {
        if (!ACTIVE_STATUSES.has(run.status) && (!runId || run.id === runId)) run.seen = true;
      }
      await this.save(entry);
    }
    return this.view(entry);
  }

  private reschedule(): void {
    if (!this.started || this.stopping || !this.timer) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.loop(), 250);
    this.timer.unref?.();
  }

  private log(level: "info" | "warn" | "error", message: string, error?: unknown): void {
    this.options.log?.(level, message, error === undefined
      ? undefined
      : { error: error instanceof Error ? error.message : String(error) });
  }
}
