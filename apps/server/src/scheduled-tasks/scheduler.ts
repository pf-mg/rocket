import { randomUUID } from "node:crypto";
import { mkdir, realpath, rmdir } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";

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
  ScheduledTaskBatch,
  ScheduledTaskBatchInput,
  ScheduledTaskBatchItems,
  ScheduledTaskBatchPreview,
  ScheduledTaskBatchSource,
  ScheduledTaskDetail,
  ScheduledTaskIndicator,
  ScheduledTaskInput,
  ScheduledTaskList,
  ScheduledTaskMode,
  ScheduledTaskModel,
  ScheduledTaskOrigin,
  ScheduledTaskPack,
  ScheduledTaskPackDecision,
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

import { isPathInside, readAutonomyConfig, type AutonomyConfig } from "../autonomy-policy.js";
import { installedPrograms } from "../command-packs.js";
import { ApiError } from "../errors.js";
import { ExecutionJournal, ExecutionStore } from "../execution-journal.js";
import { ExecutionOrchestrator } from "../execution-orchestrator.js";
import type { AutonomySessionRule } from "../execution-runner.js";
import type { WorkspaceInfo } from "../types.js";
import { MAX_BATCH_FILES, sampleFiles, scanBatchFiles, sourceBase, type MoveOptions } from "./batch-files.js";
import { isUnfinished, BatchRun, taskRules } from "./batch-run.js";
import type { ProcessedRegistry } from "./batch-store.js";
import {
  ScheduledPromptExecutor,
  type EngineProvider,
  type ModelInspection,
  type ScheduledPromptExecutorOptions,
  type ScheduledTaskEngine,
} from "./executor.js";
import {
  allowsConnectors,
  currentPacks,
  denialFromJournal,
  modelKey,
  policyChange,
  restrictPolicy,
  sameDenial,
  TASK_PACKS,
  taskCommandPacks,
  taskPolicy,
  workspaceTaskPolicy,
} from "./policy.js";
import { ExecutionSlots, ProviderCongestion, SLOT_PRIORITY } from "./slots.js";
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

const BATCH_RETRY_DELAY_MS = 5_000;
/** The engine keeps retrying a provider for this long before a file gives up. */
const BATCH_RETRY_TIMEOUT_MS = 90_000;
const INSPECTION_CACHE_MS = 3_000;
const BUSY_REFRESH_MS = 2_000;
const TEST_FILES = 3;
/** Finished batches kept in memory for whoever is looking at the table. */
const MAX_IDLE_BATCHES = 4;

const ACTIVE_STATUSES = new Set<ScheduledTaskRunStatus>(["queued", "running", "waiting", "paused"]);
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
  /** Folders outside the workspace the person has authorized. */
  authorizedFolders?: (workspace: WorkspaceInfo) => Promise<string[]>;
  resolveHostnameOrigin: (hostname: string) => Promise<ScheduledTaskOrigin | null>;
  now?: () => number;
  sleep?: ScheduledPromptExecutorOptions["sleep"];
  retryDelaysMs?: readonly number[];
  batchRetryDelayMs?: number;
  batchMove?: MoveOptions;
  turn?: Pick<ScheduledPromptExecutorOptions, "pollIntervalMs" | "turnTimeoutMs" | "idleTimeoutMs" | "retryTimeoutMs" | "startTimeoutMs" | "settledPolls">;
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
  private readonly batches = new Map<string, Promise<BatchRun | null>>();
  private readonly liveBatches = new Map<string, BatchRun>();
  private readonly registries = new Map<string, ProcessedRegistry>();
  private readonly configs = new Map<string, AutonomyConfig>();
  private readonly congestion: ProviderCongestion;
  /** Conversations of the person per provider: they go ahead of every task. */
  private busyProviders = new Map<string, number>();
  private busyRefresh: Promise<void> | null = null;
  private busyTimer: ReturnType<typeof setTimeout> | null = null;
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
    this.congestion = new ProviderCongestion(this.now);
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
    if (this.busyTimer) clearTimeout(this.busyTimer);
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
        running: ((status) => status !== undefined && status !== "paused")(this.activeRun(entry)?.status),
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
        const interrupted = this.interruptActiveRuns(entry);
        const batches = entry.runs.filter((run) => run.batch && (run.status === "paused" || run.status === "interrupted"));
        if (!interrupted && batches.length === 0) continue;
        for (const run of batches) await this.recoverBatch(run);
        await this.options.store.saveTask(entry);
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
    const paused = this.pausedBatch(entry);
    if (latest !== undefined && paused) {
      // The batch waits for the person; its notice, if any, stays.
      changed = true;
      entry.cursor = now;
      for (const occurrence of missed) this.recordOverlap(entry, "scheduled", occurrence);
    } else if (latest !== undefined) {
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
    if (paused && launch.trigger === "postponed") {
      await this.continueRun(entry, paused);
      return;
    }
    if (this.activeRun(entry)) {
      this.recordOverlap(entry, launch.trigger, launch.scheduledFor);
      this.settle(entry);
      await this.save(entry);
      return;
    }
    await this.launch(entry, launch.trigger, launch.scheduledFor);
  }

  private recordOverlap(entry: StoredTask, trigger: ScheduledTaskRunTrigger, scheduledFor: number): void {
    const run = this.record(entry, "skipped", scheduledFor);
    run.trigger = trigger;
    run.error = { code: "previous_running", message: "A execução anterior ainda estava em andamento." };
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
      batch: null,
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
      // Already waiting for the person, who knows about it.
      if (run.status === "paused") continue;
      interrupted = true;
      // A batch comes back paused: what it finished is saved.
      const resumable = run.batch !== null && !run.batch.test;
      run.status = resumable ? "paused" : "interrupted";
      run.finishedAt = resumable ? null : this.now();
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
      for (const run of removed) if (run.batch) await this.forgetBatch(run.id);
      for (const run of removed) if (run.executionId) await store.remove(run.executionId).catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  private async launch(entry: StoredTask, trigger: ScheduledTaskRunTrigger, scheduledFor: number | null): Promise<StoredRun> {
    const run = this.newRun(entry, "queued", trigger, scheduledFor);
    return await this.startRun(entry, run);
  }

  private async startRun(entry: StoredTask, run: StoredRun): Promise<StoredRun> {
    // Persisted before anything starts: a crash from here on is an
    // interruption the person decides about, never a silent second run.
    await this.save(entry);
    const controller = new AbortController();
    const active = { controller, cancelled: false, done: Promise.resolve() };
    this.controllers.set(run.id, active);
    active.done = (entry.task.batch || run.batch
      ? this.executeBatch(entry, run, controller.signal)
      : this.execute(entry, run, controller.signal))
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

  /** Checks shared by every run. Null when the run was blocked. */
  private async prepare(entry: StoredTask, run: StoredRun): Promise<{
    workspace: WorkspaceInfo;
    engine: ScheduledTaskEngine;
    /** Read again for every file: the person may change the task meanwhile. */
    policy: () => ScheduledTaskPolicy;
  } | null> {
    const { task } = entry;
    const workspace = this.workspace(entry);
    if (!workspace) {
      this.block(run, "workspace_missing", "O workspace da tarefa não está mais disponível.");
      return null;
    }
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
      this.block(
        run,
        session ? "session_archived" : "session_missing",
        session ? "A sessão da tarefa está arquivada." : "A sessão da tarefa foi excluída.",
      );
      return null;
    }

    const current = workspaceTaskPolicy(await readAutonomyConfig(workspace.path), task.mode, workspace.path);
    const policy = () => taskPolicy(restrictPolicy(task.policy, current), task);
    if (policy().allowedDirectories.length === 0) {
      this.block(run, "policy_restricted", "A política do workspace não autoriza nenhuma pasta para esta tarefa.");
      return null;
    }
    return { workspace, engine, policy };
  }

  /** Chosen in the task or, before the packs, learned from use. */
  private takesBrowser(task: ScheduledTask): boolean {
    if (task.packs) return task.packs.includes("browser");
    return task.usesBrowser && task.batch?.allowWeb !== false;
  }

  private async acquireSlots(
    task: ScheduledTask,
    model: ScheduledTaskModel,
    origin: ScheduledTaskOrigin,
    signal: AbortSignal,
    priority: number,
  ): Promise<() => void> {
    await this.refreshBusy();
    this.watchBusy();
    // The browser comes first: whoever holds a provider slot never waits
    // for another resource, so runs cannot block each other in a cycle.
    const releaseBrowser = this.takesBrowser(task)
      ? await this.slots.acquire(BROWSER_SLOT, () => 1, signal, priority)
      : null;
    try {
      const release = await this.slots.acquire(model.providerID, () => this.freeLimit(model.providerID, origin), signal, priority);
      return () => {
        release();
        releaseBrowser?.();
      };
    } catch (error) {
      releaseBrowser?.();
      throw error;
    }
  }

  private async execute(entry: StoredTask, run: StoredRun, signal: AbortSignal): Promise<void> {
    const { task } = entry;
    const prepared = await this.prepare(entry, run);
    if (!prepared) return;
    const { workspace, engine } = prepared;
    const policy = prepared.policy();
    let sessionRules;
    try {
      if (task.packs) sessionRules = taskRules(policy, await engine.toolRules?.() ?? []);
    } catch (error) {
      run.status = "failed";
      run.error = { code: "engine_unavailable", message: error instanceof Error ? error.message : String(error) };
      return;
    }

    const executor = new ScheduledPromptExecutor({
      engine,
      workspaceRoot: workspace.path,
      parentSessionId: task.sessionId,
      sessionTitle: `${task.name} · ${this.formatTime(run.scheduledFor ?? run.createdAt, task.schedule.timezone)}`,
      model: task.model,
      fallbackModel: task.fallbackModel,
      inspectModel: (model) => this.inspectModel(engine, task, model),
      ...(sessionRules ? { sessionRules, guardTools: true } : {}),
      portuguese: this.portuguese(),
      acquireSlot: async (model, origin, slotSignal) => {
        const release = await this.acquireSlots(task, model, origin, slotSignal, SLOT_PRIORITY.task);
        run.status = "running";
        run.startedAt ??= this.now();
        void this.save(entry).catch(() => undefined);
        return release;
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
      packs: taskCommandPacks(task),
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
        const denial = denialFromJournal(data);
        run.denials ??= [];
        if (run.denials.length < 50 && !run.denials.some((entry) => sameDenial(entry, denial))) run.denials.push(denial);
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
      run.status = run.warnings.length ? "warnings" : "succeeded";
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
    if (run.status === "paused" && !cancelled) return await this.finishPaused(entry, run);
    if (cancelled) await this.closeBatch(run);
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
    // Nothing new in the folder is not news.
    if (run.batch?.total === 0) return;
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

  /** Slots left for tasks after overloads and the conversations of the person. */
  private freeLimit(providerID: string, origin: ScheduledTaskOrigin): number {
    return this.congestion.limit(providerID, this.limitFor(providerID, origin)) - (this.busyProviders.get(providerID) ?? 0);
  }

  private refreshBusy(): Promise<void> {
    this.busyRefresh ??= (async () => {
      const busy = new Map<string, number>();
      const own = new Set([...this.entries.values()].flatMap((entry) => {
        const sessionId = this.activeRun(entry)?.sessionId;
        return sessionId ? [sessionId] : [];
      }));
      for (const batch of this.liveBatches.values()) for (const id of batch.sessionIds()) own.add(id);
      const seen = new Set<string>();
      for (const workspace of this.options.workspaces()) {
        if (workspace.workspaceType === "remote" || !this.options.engineReady(workspace)) continue;
        const sessions = await this.options.engineFor(workspace).busySessions?.().catch(() => []) ?? [];
        for (const { id, providerID } of sessions) {
          if (!providerID || own.has(id) || seen.has(id)) continue;
          seen.add(id);
          busy.set(providerID, (busy.get(providerID) ?? 0) + 1);
        }
      }
      this.busyProviders = busy;
      this.slots.drain();
    })().catch((error) => this.log("warn", "Could not read the busy conversations.", error)).finally(() => {
      this.busyRefresh = null;
    });
    return this.busyRefresh;
  }

  /** Someone in the queue may only be waiting for the person to finish. */
  private watchBusy(): void {
    if (this.busyTimer || this.stopping) return;
    this.busyTimer = setTimeout(() => {
      this.busyTimer = null;
      if (!this.slots.hasWaiting()) return;
      void this.refreshBusy().then(() => this.watchBusy());
    }, BUSY_REFRESH_MS);
    this.busyTimer.unref?.();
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
    return [...this.entries.values()].some((entry) => this.activeRun(entry)?.sessionId === sessionId)
      || [...this.liveBatches.values()].some((batch) => batch.usesSession(sessionId));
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
    if (active && active.status !== "paused") return "running";
    if (task.pending && task.pending.postponedUntil === null) return "attention";
    if (task.attention) return "attention";
    if (active) return "paused";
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
    const config = workspace && this.configs.get(workspace.path);
    return {
      ...structuredClone(entry.task),
      policyChange: config
        ? policyChange(entry.task.policy, workspaceTaskPolicy(config, entry.task.mode, workspace.path), entry.task)
        : null,
      workspaceName: workspace?.displayName?.trim() || workspace?.name || "",
      nextRunAt: this.nextRunAt(entry),
      indicator: this.indicator(entry),
      activeRun: active ? this.viewRun(active) : null,
      lastRun: last ? this.viewRun(last) : null,
      lastDurationMs: measured ? measured.finishedAt! - measured.startedAt! : null,
    };
  }

  /** Read before a view, which compares it with what each task has. */
  private async readConfigs(workspaces: Array<WorkspaceInfo | null | undefined>): Promise<void> {
    const paths = new Set(workspaces.flatMap((workspace) => (workspace ? [workspace.path] : [])));
    await Promise.all([...paths].map(async (path) => {
      const config = await readAutonomyConfig(path).catch(() => null);
      if (config) this.configs.set(path, config);
      else this.configs.delete(path);
    }));
  }

  private viewRun(run: StoredRun): ScheduledTaskRun {
    const live = this.liveBatches.get(run.id);
    if (live) this.syncBatch(run, live);
    return structuredClone(publicRun(run));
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
    await this.readConfigs(entries.map((entry) => this.workspace(entry)));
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
    await this.readConfigs([this.workspace(entry)]);
    return {
      task: this.view(entry),
      runs: [...entry.runs]
        .sort((left, right) => runTime(right) - runTime(left))
        .map((run) => this.viewRun(run)),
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
    startNow?: boolean;
    batch?: ScheduledTaskBatchInput | null;
    model: ScheduledTaskModel | null;
    fallbackModel: ScheduledTaskModel | null;
    mode: ScheduledTaskMode;
  }): Promise<ScheduledTaskPreview> {
    await this.ready();
    const { occurrences, warnings } = input.startNow
      ? { occurrences: [], warnings: [] }
      : previewAutomationSchedule(this.parseSchedule(input.schedule), { generatedAt: this.now() });
    const engine = this.options.engineFor(workspace);
    const config = await readAutonomyConfig(workspace.path);
    const model = input.model ? await this.describeModel(engine, input.model) : null;
    const fallbackModel = input.fallbackModel ? await this.describeModel(engine, input.fallbackModel) : null;
    return {
      occurrences,
      warnings,
      policy: workspaceTaskPolicy(config, input.mode, workspace.path),
      packs: TASK_PACKS.filter((pack) => (config.packs as string[]).includes(pack)
        || ((pack === "web" || pack === "browser") && config.operations.includes(pack))),
      programs: installedPrograms(),
      externalAllowed: this.externalAllowed(),
      model,
      fallbackModel,
      requiresModelConsent: model?.origin === "external",
      requiresFallbackConsent: fallbackModel?.origin === "external" && model?.origin !== "external",
      batch: input.batch ? await this.previewBatch(workspace, input.batch) : null,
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
    const batch = input.batch ? await this.approveBatch(workspace, input.batch) : null;
    if ((input.startNow || input.testFirst) && !batch) {
      throw new ApiError(400, "scheduled_task_batch_required", "Only batches of files can start now or be tested");
    }
    const schedule = this.parseSchedule(input.startNow ? { ...input.schedule, kind: "once", at: this.now() } : input.schedule);
    if (!input.startNow) this.assertFuture(schedule);
    const session = await this.options.engineFor(workspace).session(input.sessionId);
    if (!session) throw new ApiError(404, "session_not_found", "Session not found");
    if (session.parentID) throw new ApiError(400, "scheduled_task_child_session", "A task cannot be attached to a child session");
    const fallbackModel = input.fallbackModel ?? null;
    const externalConsent = await this.approveModels(workspace, input.model, fallbackModel, {
      model: input.confirmExternalModel === true,
      fallback: input.confirmExternalFallback === true,
      previous: [],
    });
    this.assertScripts([], input.packs, input.confirmScripts);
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
        batch,
        schedule,
        model: input.model,
        fallbackModel,
        mode,
        policy,
        ...(input.packs ? { packs: input.packs } : {}),
        includeLastResult: input.includeLastResult === true,
        notifications: input.notifications ?? "all",
        runLateWithoutAsking: input.runLateWithoutAsking === true,
        usesBrowser: input.usesBrowser === true,
        externalConsent,
        state: input.testFirst ? "paused" : "active",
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
    if (input.testFirst) await this.launch(entry, "test", null);
    else if (input.startNow) await this.launch(entry, "manual", null);
    this.reschedule();
    return this.view(entry);
  }

  /** A script can do anything on the computer, so its warning is never skipped. */
  private assertScripts(before: ScheduledTaskPack[], after: ScheduledTaskPack[] | undefined, confirmed: boolean | undefined): void {
    if (after?.includes("scripts") && !before.includes("scripts") && confirmed !== true) {
      throw new ApiError(400, "scheduled_task_scripts_unconfirmed", "Running scripts needs a confirmation");
    }
  }

  /** The person's answer to a refusal: it changes this task only. */
  async decidePacks(workspace: WorkspaceInfo, taskId: string, decision: ScheduledTaskPackDecision): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspace.id, taskId);
    const { task } = entry;
    const target = decision.runId ? entry.runs.find((candidate) => candidate.id === decision.runId) : null;
    if (decision.runId && !target) throw new ApiError(404, "scheduled_task_batch_not_found", "Run not found");
    if (decision.action === "keep") {
      task.keptBlocked = TASK_PACKS.filter((pack) => task.keptBlocked?.includes(pack) || decision.packs.includes(pack));
      await this.save(entry);
      return this.view(entry);
    }
    const before = currentPacks(task);
    const packs = TASK_PACKS.filter((pack) => before.includes(pack) || decision.packs.includes(pack));
    this.assertScripts(before, packs, decision.confirmScripts);
    // The files being answered finish with what they had.
    const active = this.activeRun(entry);
    if (target && active && active.id !== target.id) this.assertIdle(entry);
    if (task.batch) task.batch.allowConnectors = allowsConnectors(task);
    task.packs = packs;
    task.keptBlocked = task.keptBlocked?.filter((pack) => !packs.includes(pack));
    task.updatedAt = this.now();
    await this.save(entry);
    if (target) await this.repeatDenied(entry, target);
    await this.readConfigs([workspace]);
    return this.view(entry);
  }

  private async repeatDenied(entry: StoredTask, run: StoredRun): Promise<void> {
    const { task } = entry;
    if (!run.batch || run.batch.test) {
      // A sample is quick and leaves the originals where they are: do it over.
      if (!this.activeRun(entry)) await this.launch(entry, run.batch ? "test" : "manual", null);
      return;
    }
    const batch = await this.loadBatch(run, task.id);
    if (!batch) throw new ApiError(409, "scheduled_task_batch_missing", "The state of the batch was not found");
    const packs = currentPacks(task);
    const freed = await batch.retryFailed((item) => isUnfinished(item) && (item.denials ?? []).some((denial) =>
      denial.packs.length > 0 && denial.packs.every((pack) => packs.includes(pack))));
    if (this.liveBatches.has(run.id) && !batch.isPaused()) return;
    if (freed > 0 || batch.counts().remaining > 0) await this.continueRun(entry, run);
  }

  private async approvedPolicy(
    workspace: WorkspaceInfo,
    mode: ScheduledTaskMode,
    shown: ScheduledTaskPolicy | undefined,
  ): Promise<ScheduledTaskPolicy> {
    const current = workspaceTaskPolicy(await readAutonomyConfig(workspace.path), mode, workspace.path);
    return shown ? restrictPolicy(shown, current) : current;
  }

  /** Gives the task what the person saw and confirmed, never more than the workspace. */
  async updatePolicy(workspace: WorkspaceInfo, taskId: string, shown: ScheduledTaskPolicy): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspace.id, taskId);
    entry.task.policy = await this.approvedPolicy(workspace, entry.task.mode, shown);
    entry.task.updatedAt = this.now();
    await this.save(entry);
    await this.readConfigs([workspace]);
    return this.view(entry);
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
    const batch = input.batch === undefined
      ? task.batch
      : input.batch ? await this.approveBatch(workspace, input.batch) : null;
    if ((input.startNow || input.testFirst) && !batch) {
      throw new ApiError(400, "scheduled_task_batch_required", "Only batches of files can start now or be tested");
    }
    if (input.startNow || input.testFirst) this.assertIdle(entry);
    const schedule = input.startNow
      ? this.parseSchedule({ kind: "once", timezone: (input.schedule ?? task.schedule).timezone, at: this.now() })
      : input.schedule === undefined ? task.schedule : this.parseSchedule(input.schedule);
    const scheduleChanged = JSON.stringify(schedule) !== JSON.stringify(task.schedule);
    if (scheduleChanged && !input.startNow) this.assertFuture(schedule);
    // Consent was given for what would be sent then: other files, other consent.
    const sameData = JSON.stringify(batch?.source ?? null) === JSON.stringify(task.batch?.source ?? null);
    const model = input.model ?? task.model;
    const fallbackModel = input.fallbackModel === undefined ? task.fallbackModel : input.fallbackModel;
    const externalConsent = await this.approveModels(workspace, model, fallbackModel, {
      model: input.confirmExternalModel === true,
      fallback: input.confirmExternalFallback === true,
      previous: sameData ? task.externalConsent : [],
    });
    this.assertScripts(task.packs ?? [], input.packs, input.confirmScripts);
    const mode = input.mode ?? task.mode;
    // Saving what the dialog showed renews the approval; without it the
    // approval already given stays as it is.
    const policy = input.policy ? await this.approvedPolicy(workspace, mode, input.policy) : task.policy;
    const now = this.now();
    Object.assign(task, {
      name: input.name === undefined ? task.name : taskName(input.name, prompt),
      prompt,
      batch,
      schedule,
      model,
      fallbackModel,
      mode,
      policy,
      ...(input.packs ? { packs: input.packs, keptBlocked: task.keptBlocked?.filter((pack) => !input.packs!.includes(pack)) } : {}),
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
    if (input.testFirst) task.state = "paused";
    else if (input.startNow) task.state = "active";
    await this.save(entry);
    if (input.testFirst) await this.launch(entry, "test", null);
    else if (input.startNow) await this.launch(entry, "manual", null);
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
    await running?.done.catch(() => undefined);
    for (const run of entry.runs) if (run.batch) await this.forgetBatch(run.id);
    await this.registry(taskId).remove();
    this.registries.delete(taskId);
    await this.options.store.removeTask(taskId);
  }

  async runNow(workspaceId: string, taskId: string): Promise<ScheduledTaskView> {
    await this.ready();
    const entry = this.require(workspaceId, taskId);
    const paused = this.pausedBatch(entry);
    if (paused) {
      await this.continueRun(entry, paused);
      return this.view(entry);
    }
    this.assertIdle(entry);
    const { task } = entry;
    // A batch saved to be tested first starts for real here.
    if (task.state === "paused" && task.batch && task.schedule.kind === "once" && task.schedule.at <= this.now()) task.state = "active";
    const pending = task.pending;
    task.pending = null;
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
    } else if (active?.status === "paused") {
      entry.task.pending = null;
      await this.finish(entry, active, true);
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
      const paused = this.pausedBatch(entry);
      if (paused) await this.finish(entry, paused, true);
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

  // -------------------------------------------------------------------------
  // Batches of files
  // -------------------------------------------------------------------------

  private portuguese(): boolean {
    return this.settings.locale.toLowerCase().startsWith("pt");
  }

  private registry(taskId: string): ProcessedRegistry {
    let registry = this.registries.get(taskId);
    if (!registry) this.registries.set(taskId, registry = this.options.store.processedRegistry(taskId));
    return registry;
  }

  /** The person's folders: the workspace, the authorized ones and the policy's. */
  private async batchRoots(workspace: WorkspaceInfo): Promise<string[]> {
    const { allowedDirectories } = await readAutonomyConfig(workspace.path);
    const roots = [workspace.path, ...allowedDirectories, ...(await this.options.authorizedFolders?.(workspace) ?? [])];
    return await Promise.all(roots.map((root) => realpath(root).catch(() => resolve(root))));
  }

  /** First path of the source nobody authorized. Links are resolved first. */
  private async unauthorizedPath(workspace: WorkspaceInfo, source: ScheduledTaskBatchSource): Promise<string | null> {
    const roots = await this.batchRoots(workspace);
    const folders = source.kind === "folder" ? [source.path] : [...new Set(source.paths.map((path) => dirname(path)))];
    for (const folder of folders) {
      const real = await realpath(folder).catch(() => resolve(folder));
      if (!roots.some((root) => isPathInside(root, real))) return folder;
    }
    return null;
  }

  private async approveBatch(workspace: WorkspaceInfo, input: ScheduledTaskBatchInput): Promise<ScheduledTaskBatch> {
    const { source } = input;
    const paths = source.kind === "folder" ? [source.path] : source.paths;
    if (paths.length === 0 || paths.length > MAX_BATCH_FILES || !paths.every((path) => isAbsolute(path))) {
      throw new ApiError(400, "scheduled_task_batch_invalid_source", "Choose at least one file or a folder");
    }
    const unauthorized = await this.unauthorizedPath(workspace, source);
    if (unauthorized) {
      throw new ApiError(400, "scheduled_task_batch_not_authorized", "The folder is not authorized", { path: unauthorized });
    }
    const base = sourceBase(source);
    const roots = await this.batchRoots(workspace);
    const realBase = await realpath(base).catch(() => base);
    // Loose files may only have an unauthorized folder in common.
    const home = roots.some((root) => isPathInside(root, realBase)) ? base : workspace.path;
    const [results, processed] = this.portuguese() ? ["Resultados", "Processados"] : ["Results", "Processed"];
    return {
      source: source.kind === "folder"
        ? { ...source, path: base, extensions: [...new Set(source.extensions.map((entry) => entry.toLowerCase().replace(/^\./, "")))].sort() }
        : { kind: "files", paths: [...new Set(source.paths.map((path) => resolve(path)))] },
      output: input.output ?? "answer",
      editOriginals: input.editOriginals === true,
      moveProcessed: input.moveProcessed === true,
      onlyChanged: input.onlyChanged !== false,
      allowWeb: input.allowWeb === true,
      ...(input.allowConnectors === undefined ? {} : { allowConnectors: input.allowConnectors }),
      baseDirectory: base,
      outputDirectory: join(home, results!),
      processedDirectory: join(home, processed!),
    };
  }

  /** Output folders of every batch: never an input, whatever their name. */
  private batchFolders(): string[] {
    return [...this.entries.values()].flatMap(({ task }) =>
      task.batch ? [task.batch.outputDirectory, task.batch.processedDirectory] : []);
  }

  private async previewBatch(workspace: WorkspaceInfo, input: ScheduledTaskBatchInput): Promise<ScheduledTaskBatchPreview> {
    const empty: ScheduledTaskBatchPreview = {
      unauthorizedPath: null, issue: null, total: 0, bytes: 0, types: {}, sample: [], outputDirectory: null, processedDirectory: null,
    };
    let batch: ScheduledTaskBatch;
    try {
      batch = await this.approveBatch(workspace, input);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const path = (error.details as { path?: unknown } | undefined)?.path;
      if (error.code === "scheduled_task_batch_not_authorized" && typeof path === "string") return { ...empty, unauthorizedPath: path };
      return { ...empty, issue: { code: "invalid_source", message: error.message } };
    }
    try {
      const scan = await scanBatchFiles(batch.source, { exclude: this.batchFolders() });
      return {
        ...empty,
        issue: scan.truncated ? { code: "too_many_files", message: `O limite é de ${MAX_BATCH_FILES} arquivos por lote.` } : null,
        total: scan.files.length,
        bytes: scan.bytes,
        types: scan.types,
        sample: scan.files.slice(0, 5).map((file) => file.name),
        outputDirectory: batch.outputDirectory,
        processedDirectory: batch.processedDirectory,
      };
    } catch (error) {
      return { ...empty, issue: { code: "source_unavailable", message: error instanceof Error ? error.message : String(error) } };
    }
  }

  private pausedBatch(entry: StoredTask): StoredRun | null {
    return entry.runs.find((run) => run.batch && run.status === "paused") ?? null;
  }

  private async loadBatch(run: StoredRun, taskId: string): Promise<BatchRun | null> {
    const live = this.liveBatches.get(run.id);
    if (live) return live;
    let loading = this.batches.get(run.id);
    if (!loading) {
      loading = (async () => {
        const store = this.options.store.batchRun(run.id);
        const state = await store.load();
        if (!state) return null;
        const batch = new BatchRun(store, this.registry(taskId), state);
        batch.test = run.batch?.test === true;
        return batch;
      })();
      this.batches.set(run.id, loading);
      for (const id of this.batches.keys()) {
        if (this.batches.size <= MAX_IDLE_BATCHES) break;
        if (id !== run.id && !this.liveBatches.has(id)) this.batches.delete(id);
      }
    }
    return await loading;
  }

  private async recoverBatch(run: StoredRun): Promise<void> {
    const batch = await this.loadBatch(run, run.taskId);
    if (!batch) return;
    await batch.recover();
    this.syncBatch(run, batch);
  }

  private async forgetBatch(runId: string): Promise<void> {
    this.batches.delete(runId);
    this.liveBatches.delete(runId);
    await this.options.store.batchRun(runId).remove().catch((error) => this.log("warn", "Could not remove the state of a batch.", error));
  }

  private syncBatch(run: StoredRun, batch: BatchRun): void {
    if (!run.batch) return;
    const averageMs = batch.averageMs();
    const counts = batch.counts();
    const origin = this.providerOrigins.get(run.batch.model.providerID) ?? "external";
    const left = run.batch.test ? run.batch.found : counts.remaining + counts.running;
    const task = this.entries.get(run.taskId)?.task;
    const parallel = task && this.takesBrowser(task)
      ? 1
      : Math.max(1, Math.min(left, this.limitFor(run.batch.model.providerID, origin)));
    Object.assign(run.batch, counts, {
      averageMs,
      estimateMs: averageMs === null || left === 0 ? null : Math.round((averageMs * left) / parallel),
      moved: batch.moved(),
      denied: batch.denied(),
    });
  }

  private async startBatch(entry: StoredTask, run: StoredRun, workspace: WorkspaceInfo): Promise<BatchRun | null> {
    const { task } = entry;
    const batch = task.batch!;
    const unauthorized = await this.unauthorizedPath(workspace, batch.source);
    if (unauthorized) {
      this.block(run, "batch_not_authorized", `A pasta não está mais autorizada: ${unauthorized}`);
      return null;
    }
    let scan;
    try {
      scan = await scanBatchFiles(batch.source, { exclude: this.batchFolders() });
    } catch {
      this.block(run, "batch_source_missing", `Não foi possível ler a pasta ${batch.baseDirectory}.`);
      return null;
    }
    if (scan.truncated) {
      this.block(run, "batch_too_many_files", `A pasta tem mais de ${MAX_BATCH_FILES} arquivos.`);
      return null;
    }
    const test = run.trigger === "test";
    let files = scan.files;
    if (test) {
      files = sampleFiles(files, TEST_FILES);
    } else if (batch.onlyChanged && task.schedule.kind !== "once") {
      const registry = this.registry(task.id);
      const fresh = [];
      for (const file of files) if (await registry.isNew(file)) fresh.push(file);
      files = fresh;
    }
    const time = this.formatFolderTime(run.createdAt, task.schedule.timezone);
    const label = test ? (this.portuguese() ? `Teste ${time}` : `Test ${time}`) : time;
    run.batch = {
      total: files.length, done: 0, failed: 0, blocked: 0, running: 0, remaining: files.length,
      test,
      found: scan.files.length,
      outputDirectory: await this.freeFolder(join(batch.outputDirectory, label)),
      csvPath: null,
      model: task.model,
      averageMs: null,
      estimateMs: null,
      pause: null,
      moved: 0,
      returned: 0,
    };
    if (files.length === 0) return null;
    const store = this.options.store.batchRun(run.id);
    const manifest = { version: 1 as const, runId: run.id, taskId: task.id, batch: structuredClone(batch), outputDirectory: run.batch.outputDirectory, files };
    const items = await store.create(manifest);
    const created = new BatchRun(store, this.registry(task.id), { manifest, items, revision: 0 });
    created.test = test;
    this.batches.set(run.id, Promise.resolve(created));
    return created;
  }

  private formatFolderTime(timestamp: number, timezone: string): string {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timezone,
    }).formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}h${parts.minute}`;
  }

  /** Creates the folder of one execution; two in the same minute get two. */
  private async freeFolder(wanted: string): Promise<string> {
    await mkdir(dirname(wanted), { recursive: true });
    for (let attempt = 1; ; attempt += 1) {
      const path = attempt === 1 ? wanted : `${wanted} (${attempt})`;
      try {
        await mkdir(path);
        return path;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt > 1_000) throw error;
      }
    }
  }

  private async executeBatch(entry: StoredTask, run: StoredRun, signal: AbortSignal): Promise<void> {
    const { task } = entry;
    const prepared = await this.prepare(entry, run);
    if (!prepared) return;
    const { workspace, engine } = prepared;
    const batch = run.batch ? await this.loadBatch(run, task.id) : await this.startBatch(entry, run, workspace);
    if (!batch) {
      if (run.status === "blocked") return;
      if (run.batch?.total === 0) {
        run.status = "succeeded";
        run.seen = true;
        await rmdir(run.batch.outputDirectory).catch(() => undefined);
        await rmdir(dirname(run.batch.outputDirectory)).catch(() => undefined);
        return;
      }
      return this.block(run, "batch_state_missing", "O estado do lote não foi encontrado.");
    }
    const state = run.batch!;
    state.pause = null;
    run.error = null;
    this.liveBatches.set(run.id, batch);
    try {
      const move = this.options.batchMove ? { move: this.options.batchMove } : {};
      await batch.moveLeftovers(move);
      let inspection: { key: string; at: number; result: Promise<ModelInspection> } | null = null;
      let warned = false;
      let connectors: Promise<string[]> | null = null;
      let toolRules: Promise<AutonomySessionRule[]> | null = null;
      const result = await batch.run({
        engine,
        workspaceRoot: workspace.path,
        workspaceId: workspace.id,
        task: () => task,
        policy: prepared.policy,
        portuguese: this.portuguese(),
        toolRules: async () => {
          toolRules ??= (engine.toolRules?.() ?? Promise.resolve([])).catch((error: unknown) => {
            toolRules = null;
            throw error;
          });
          return await toolRules;
        },
        connectors: async () => {
          if (allowsConnectors(task) || !engine.connectors) return null;
          connectors ??= engine.connectors().catch((error: unknown) => {
            connectors = null;
            throw error;
          });
          return await connectors;
        },
        inspect: (model) => {
          const key = modelKey(model);
          if (!inspection || inspection.key !== key || Date.now() - inspection.at > INSPECTION_CACHE_MS) {
            inspection = { key, at: Date.now(), result: this.inspectModel(engine, task, model) };
          }
          return inspection.result;
        },
        acquireSlot: async (model, origin, slotSignal) => {
          const release = await this.acquireSlots(task, model, origin, slotSignal, SLOT_PRIORITY.batch);
          if (run.status === "queued") {
            run.status = "running";
            run.startedAt ??= this.now();
            void this.save(entry).catch(() => undefined);
          }
          return release;
        },
        onOverload: (model) => {
          this.congestion.overloaded(model.providerID, this.limitFor(model.providerID, this.providerOrigins.get(model.providerID) ?? "external"));
        },
        onSuccess: (model) => {
          const limit = this.limitFor(model.providerID, this.providerOrigins.get(model.providerID) ?? "external");
          if (this.congestion.succeeded(model.providerID, limit)) this.slots.drain(model.providerID);
        },
        onBrowser: () => { task.usesBrowser = true; },
        onModel: (model) => {
          run.model = model;
          state.model = model;
        },
        onFallback: (reason) => {
          run.fallback = { ...reason, at: this.now() };
          void this.save(entry).catch(() => undefined);
        },
        onPause: (issue) => {
          state.pause = issue;
          run.status = "paused";
          run.error = issue;
          task.attention = { ...issue, at: this.now() };
        },
        onWaiting: (waiting) => {
          if (this.stopping || (run.status !== "running" && run.status !== "waiting")) return;
          const status = waiting ? "waiting" : "running";
          // Where the person answers: the first file that asked something.
          const asking = waiting ? batch.items.find((item) => item.status === "waiting")?.sessionId ?? null : null;
          if (run.status === status && run.sessionId === asking) return;
          run.sessionId = asking;
          run.status = status;
          void this.save(entry).catch(() => undefined);
          // One notice per batch, however many files ask something.
          if (waiting && !warned) this.emit("attention", entry, run);
          warned ||= waiting;
        },
        sleep: this.options.sleep ?? abortableSleep,
        retryDelayMs: this.options.batchRetryDelayMs ?? BATCH_RETRY_DELAY_MS,
        now: this.now,
        turn: { retryTimeoutMs: BATCH_RETRY_TIMEOUT_MS, pollIntervalMs: 700, settledPolls: 2, ...this.options.turn },
        ...move,
      }, signal);
      if (result === "paused") {
        run.status = "paused";
        return;
      }
      // Before the status: whoever sees the batch ended also finds its spreadsheet.
      await this.closeBatch(run);
      const counts = batch.counts();
      run.status = counts.done === 0 ? "failed" : counts.failed || counts.blocked || batch.hasWarnings() ? "warnings" : "succeeded";
      if (run.status === "failed") {
        run.error = batch.items.find((item) => item.error)?.error ?? { code: "execution_failed", message: "Nenhum arquivo foi concluído." };
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      // While Rocket closes, files in progress go back to the queue here.
      if (signal.aborted) await batch.recover().catch(() => undefined);
      this.syncBatch(run, batch);
      this.liveBatches.delete(run.id);
    }
  }

  private async finishPaused(entry: StoredTask, run: StoredRun): Promise<void> {
    if (!this.entries.has(entry.task.id)) return;
    await this.save(entry);
    if (run.batch?.pause) this.emit("attention", entry, run);
  }

  /** Writes the spreadsheet of a batch that ended. */
  private async closeBatch(run: StoredRun): Promise<void> {
    if (!run.batch || run.batch.total === 0) return;
    run.warnings = run.warnings.filter((warning) => warning !== "csv_failed");
    try {
      const batch = await this.loadBatch(run, run.taskId);
      if (!batch) return;
      this.syncBatch(run, batch);
      run.batch.csvPath = await batch.writeCsv(this.portuguese());
    } catch (error) {
      this.log("warn", `Could not write the spreadsheet of batch ${run.id}.`, error);
      run.warnings.push("csv_failed");
    }
  }

  /** Continues a batch from the files that are left. */
  private async continueRun(entry: StoredTask, run: StoredRun): Promise<void> {
    if (this.stopping) throw new ApiError(503, "scheduled_task_stopping", "Rocket is shutting down");
    const { task } = entry;
    if (task.pending?.kind === "interrupted") task.pending = null;
    task.attention = null;
    const finishing = this.controllers.get(run.id);
    const live = this.liveBatches.get(run.id);
    if (finishing && live) {
      // The last files before the pause are still being answered.
      live.resume();
      run.status = "running";
      if (run.batch) run.batch.pause = null;
      await this.save(entry);
      return;
    }
    await finishing?.done;
    const batch = await this.loadBatch(run, task.id);
    if (!batch) throw new ApiError(409, "scheduled_task_batch_missing", "The state of the batch was not found");
    await batch.recover();
    batch.resume();
    run.status = "queued";
    run.finishedAt = null;
    run.error = null;
    run.fallback = null;
    run.seen = false;
    await this.startRun(entry, run);
  }

  private requireBatch(workspaceId: string, taskId: string, runId: string): { entry: StoredTask; run: StoredRun } {
    const entry = this.require(workspaceId, taskId);
    const run = entry.runs.find((candidate) => candidate.id === runId && candidate.batch);
    if (!run) throw new ApiError(404, "scheduled_task_batch_not_found", "Batch not found");
    return { entry, run };
  }

  async batchItems(workspaceId: string, taskId: string, runId: string, since: number): Promise<ScheduledTaskBatchItems> {
    await this.ready();
    const { run } = this.requireBatch(workspaceId, taskId, runId);
    const batch = await this.loadBatch(run, taskId);
    const changes = batch?.changes(since) ?? { revision: 0, items: [] };
    return { runId, ...changes, batch: this.viewRun(run).batch! };
  }

  /** Files being answered finish; no other starts. */
  async pauseBatch(workspaceId: string, taskId: string, runId: string): Promise<ScheduledTaskView> {
    await this.ready();
    const { entry, run } = this.requireBatch(workspaceId, taskId, runId);
    const live = this.liveBatches.get(run.id);
    if (live && run.status !== "paused") {
      live.pause();
      run.status = "paused";
      await this.save(entry);
    }
    return this.view(entry);
  }

  /** Also takes up a cancelled batch, while no other run is active. */
  async continueBatch(workspaceId: string, taskId: string, runId: string): Promise<ScheduledTaskView> {
    await this.ready();
    const { entry, run } = this.requireBatch(workspaceId, taskId, runId);
    if (run.status !== "paused") {
      this.assertIdle(entry);
      if (!run.batch!.remaining) throw new ApiError(409, "scheduled_task_batch_finished", "The batch has no files left");
    }
    await this.continueRun(entry, run);
    return this.view(entry);
  }

  async retryBatchFailures(workspaceId: string, taskId: string, runId: string): Promise<ScheduledTaskView> {
    await this.ready();
    const { entry, run } = this.requireBatch(workspaceId, taskId, runId);
    if (run.status !== "paused") this.assertIdle(entry);
    else await this.controllers.get(run.id)?.done;
    const batch = await this.loadBatch(run, taskId);
    if (!batch) throw new ApiError(409, "scheduled_task_batch_missing", "The state of the batch was not found");
    if (await batch.retryFailed() === 0) throw new ApiError(409, "scheduled_task_batch_no_failures", "No file failed");
    await this.continueRun(entry, run);
    return this.view(entry);
  }

  /** Brings the originals of one execution back from the processed folder. */
  async returnBatchFiles(workspaceId: string, taskId: string, runId: string): Promise<{ returned: number; failed: number }> {
    await this.ready();
    const { entry, run } = this.requireBatch(workspaceId, taskId, runId);
    if (this.controllers.has(run.id)) throw new ApiError(409, "scheduled_task_running", "The task is already running");
    const batch = await this.loadBatch(run, taskId);
    if (!batch) throw new ApiError(409, "scheduled_task_batch_missing", "The state of the batch was not found");
    const result = await batch.returnFiles(this.options.batchMove ? { move: this.options.batchMove } : {});
    run.batch!.returned += result.returned;
    this.syncBatch(run, batch);
    await this.save(entry);
    return result;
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
