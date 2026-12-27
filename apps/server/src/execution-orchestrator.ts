import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  artifactTypeAllowed,
  artifactTypeFromPath,
  defaultAutonomyPolicy,
  isPathInside,
  normalizeDirectoryList,
  resolvePolicyPath,
  type AutonomyMode,
  type AutonomyOperation,
} from "./autonomy-policy.js";
import {
  summarizeArtifactValidations,
  validateArtifact,
  type ArtifactExpectation,
  type ArtifactIssue,
  type ArtifactValidation,
} from "./artifact-validation.js";
import { ExecutionJournal, ExecutionStore } from "./execution-journal.js";
import {
  AutonomyTaskBlockedError,
  type ExecutionArtifact,
  type ExecutionCreateInput,
  type ExecutionPlanner,
  type ExecutionRecord,
  type ExecutionTaskExecutor,
  type ExecutionTaskRecord,
  type ExecutionTaskStatus,
  type PlannedTask,
  type TaskExecutionResult,
} from "./execution-types.js";

export class AutonomyModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AutonomyModeError";
  }
}

export interface ExecutionOrchestratorOptions {
  workspaceRoot: string;
  workspaceId: string;
  planner: ExecutionPlanner;
  executor: ExecutionTaskExecutor;
  store?: ExecutionStore;
  /** Boundary used to discover artifacts produced after a task started. */
  now?: () => number;
}

interface ActiveExecution {
  controller: AbortController;
  promise: Promise<ExecutionRecord>;
}

const TERMINAL_TASK_STATUSES = new Set<ExecutionTaskStatus>(["completed", "completed_with_warnings", "failed", "blocked", "cancelled"]);
const SUCCESSFUL_TASK_STATUSES = new Set<ExecutionTaskStatus>(["completed", "completed_with_warnings"]);
const TERMINAL_EXECUTION_STATUSES = new Set(["completed", "completed_with_warnings", "failed", "cancelled"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimText(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function defaultName(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, " ").trim();
  return singleLine.length > 80 ? `${singleLine.slice(0, 77)}...` : singleLine || "Execução autônoma";
}

function sanitizeTaskId(value: string, index: number): string {
  const cleaned = value.trim().replace(/[^A-Za-z0-9._-]/g, "-");
  return cleaned || `task-${index + 1}`;
}

function normalizeExpectedArtifacts(value: unknown): ArtifactExpectation[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const expectation: ArtifactExpectation = {};
    const path = trimText(entry.path);
    const directory = trimText(entry.directory);
    const type = trimText(entry.type).toLowerCase();
    if (path) expectation.path = path;
    if (directory) expectation.directory = directory;
    if (type) expectation.type = type;
    if (typeof entry.minBytes === "number" && entry.minBytes > 0) expectation.minBytes = entry.minBytes;
    if (Array.isArray(entry.requiredText)) {
      expectation.requiredText = entry.requiredText.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []));
    }
    if (Array.isArray(entry.requiredHeaders)) {
      expectation.requiredHeaders = entry.requiredHeaders.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []));
    }
    if (Array.isArray(entry.requiredSheets)) {
      expectation.requiredSheets = entry.requiredSheets.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []));
    }
    return Object.keys(expectation).length ? [expectation] : [];
  });
}

function hasDependencyCycle(tasks: ExecutionTaskRecord[]): string[] | null {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];

  const visit = (id: string): string[] | null => {
    if (state.get(id) === "done") return null;
    if (state.get(id) === "visiting") {
      const start = stack.indexOf(id);
      return [...stack.slice(start >= 0 ? start : 0), id];
    }
    state.set(id, "visiting");
    stack.push(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, "done");
    return null;
  };

  for (const task of tasks) {
    const cycle = visit(task.id);
    if (cycle) return cycle;
  }
  return null;
}

function normalizePlan(plan: PlannedTask[]): ExecutionTaskRecord[] {
  if (!Array.isArray(plan) || plan.length === 0) throw new Error("O planejador não retornou tarefas.");
  if (plan.length > 200) throw new Error("O plano excede o limite de 200 tarefas.");
  const tasks: ExecutionTaskRecord[] = [];
  const ids = new Set<string>();
  for (const [index, entry] of plan.entries()) {
    if (!isRecord(entry)) throw new Error(`Tarefa ${index + 1} inválida no plano.`);
    const id = sanitizeTaskId(trimText(entry.id, `task-${index + 1}`), index);
    if (ids.has(id)) throw new Error(`Tarefa duplicada no plano: ${id}`);
    ids.add(id);
    const prompt = trimText(entry.prompt);
    if (!prompt) throw new Error(`Tarefa ${id} não possui instruções.`);
    tasks.push({
      id,
      title: trimText(entry.title, `Tarefa ${index + 1}`),
      prompt,
      dependsOn: Array.isArray(entry.dependsOn)
        ? [...new Set(entry.dependsOn.flatMap((value) => (typeof value === "string" && value.trim() ? [value.trim()] : [])))]
        : [],
      expectedArtifacts: normalizeExpectedArtifacts(entry.expectedArtifacts),
      status: "pending",
      attempts: 0,
      warnings: [],
      artifacts: [],
    });
  }
  const byId = new Map(tasks.map((task) => [task.id, task]));
  for (const task of tasks) {
    for (const dependency of task.dependsOn) {
      if (!byId.has(dependency)) throw new Error(`Tarefa ${task.id} depende de ${dependency}, que não existe no plano.`);
      if (dependency === task.id) throw new Error(`Tarefa ${task.id} depende de si mesma.`);
    }
  }
  const cycle = hasDependencyCycle(tasks);
  if (cycle) throw new Error(`O plano contém um ciclo de dependências: ${cycle.join(" -> ")}`);
  return tasks;
}

export async function discoverArtifacts(
  directory: string,
  since: number,
  types: string[],
  limit = 40,
): Promise<string[]> {
  const found: string[] = [];
  const visit = async (current: string, depth: number): Promise<void> => {
    if (found.length >= limit || depth > 4) return;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= limit) break;
      if (entry.name.startsWith(".")) continue;
      const path = join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await visit(path, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const type = artifactTypeFromPath(path);
      if (types.length && !types.includes("any") && !types.includes(type)) continue;
      try {
        const info = await stat(path);
        if (info.mtimeMs + 2_000 < since) continue;
        found.push(resolve(path));
      } catch {
        // Ignore files that disappear during discovery.
      }
    }
  };
  await visit(resolve(directory), 0);
  return found;
}

/**
 * Executions running in this process, across orchestrator instances: reading a
 * record through another instance must not mistake it for an interrupted one.
 */
const processActiveExecutions = new Set<string>();

export class ExecutionOrchestrator {
  private readonly store: ExecutionStore;
  private readonly active = new Map<string, ActiveExecution>();
  private readonly now: () => number;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: ExecutionOrchestratorOptions) {
    this.store = options.store ?? new ExecutionStore(options.workspaceRoot);
    this.now = options.now ?? Date.now;
  }

  async create(input: ExecutionCreateInput): Promise<ExecutionRecord> {
    if (input.mode === "supervised") {
      throw new AutonomyModeError("O modo supervisionado é interativo; use uma conversa normal ou escolha semi-autônomo/autônomo.");
    }
    const prompt = input.prompt.trim();
    if (!prompt) throw new AutonomyModeError("O prompt da execução é obrigatório.");
    const destination = input.destination?.trim()
      ? resolvePolicyPath(this.options.workspaceRoot, input.destination)
      : undefined;
    const allowedDirectories = input.allowedDirectories !== undefined
      ? normalizeDirectoryList(input.allowedDirectories, this.options.workspaceRoot)
      : normalizeDirectoryList([this.options.workspaceRoot, ...(destination ? [destination] : [])], this.options.workspaceRoot);
    if (!allowedDirectories.length) {
      throw new AutonomyModeError("Informe ao menos um diretório autorizado para a execução.");
    }
    const defaultPolicy = defaultAutonomyPolicy(input.mode, this.options.workspaceRoot);
    const now = this.now();
    const record: ExecutionRecord = {
      version: 1,
      id: `exe_${now.toString(36)}_${randomUUID().slice(0, 8)}`,
      workspaceId: input.workspaceId,
      name: input.name?.trim() || defaultName(prompt),
      prompt,
      mode: input.mode,
      status: "pending",
      createdAt: now,
      updatedAt: now,
      ...(destination ? { destination } : {}),
      ...(input.model ? { model: input.model } : {}),
      operations: (input.operations ?? defaultPolicy.operations).map((entry) => entry.toLowerCase()),
      allowedDirectories,
      artifactTypes: (input.artifactTypes ?? defaultPolicy.artifactTypes).map((entry) => entry.toLowerCase()),
      onUnauthorized: input.onUnauthorized ?? (input.mode === "fully" ? "block" : "ask"),
      allowQuestions: input.allowQuestions ?? (input.operations ?? defaultPolicy.operations).includes("question"),
      allowedCommands: input.allowedCommands ?? [],
      ...(input.packs ? { packs: input.packs } : {}),
      maxAttempts: Math.min(5, Math.max(1, input.maxAttempts ?? defaultPolicy.maxAttempts)),
      maxConcurrency: Math.min(4, Math.max(1, input.maxConcurrency ?? defaultPolicy.maxConcurrency)),
      skills: [],
      tasks: [],
      warnings: [],
    };
    await this.store.write(record);
    const journal = new ExecutionJournal(this.options.workspaceRoot, record.id);
    await journal.append("execution.created", {
      name: record.name,
      prompt: record.prompt,
      mode: record.mode,
      operations: record.operations,
      allowedDirectories: record.allowedDirectories,
      artifactTypes: record.artifactTypes,
      onUnauthorized: record.onUnauthorized,
      maxAttempts: record.maxAttempts,
      maxConcurrency: record.maxConcurrency,
    });
    return record;
  }

  async start(executionId: string): Promise<ExecutionRecord> {
    const existing = this.active.get(executionId);
    if (existing) return await existing.promise;
    const record = await this.requireRecord(executionId);
    if (TERMINAL_EXECUTION_STATUSES.has(record.status)) return record;
    const controller = new AbortController();
    const active: ActiveExecution = { controller, promise: Promise.resolve(record) };
    this.active.set(executionId, active);
    processActiveExecutions.add(executionId);
    const promise = this.run(record, controller.signal).finally(() => {
      this.active.delete(executionId);
      processActiveExecutions.delete(executionId);
    });
    active.promise = promise;
    return await promise;
  }

  /** Start without waiting, for HTTP handlers that return immediately. */
  startInBackground(executionId: string): void {
    if (this.active.has(executionId)) return;
    void this.start(executionId).catch(async () => {
      const record = await this.store.read(executionId).catch(() => null);
      if (!record) return;
      record.status = "failed";
      record.error = record.error ?? "Falha inesperada ao executar o lote.";
      record.finishedAt = this.now();
      record.updatedAt = this.now();
      await this.persist(record);
    });
  }

  async resume(executionId: string, options: { retryFailed?: boolean } = {}): Promise<ExecutionRecord> {
    if (this.active.has(executionId)) return await this.active.get(executionId)!.promise;
    const record = await this.requireRecord(executionId);
    if (record.status === "completed" || record.status === "completed_with_warnings") {
      return record;
    }
    const controller = new AbortController();
    const active: ActiveExecution = { controller, promise: Promise.resolve(record) };
    this.active.set(executionId, active);
    try {
      const retryFailed = options.retryFailed !== false;
      for (const task of record.tasks) {
        if (task.status === "running") {
          task.status = "pending";
          task.warnings.push("Retomada após interrupção do processo.");
        } else if (retryFailed && (task.status === "failed" || task.status === "blocked" || task.status === "cancelled")) {
          task.status = "pending";
          task.error = undefined;
          task.blockedReason = undefined;
        }
      }
      record.status = "running";
      record.interrupted = false;
      record.resumedAt = this.now();
      record.finishedAt = undefined;
      record.cancelledAt = undefined;
      await this.persist(record);
      const journal = new ExecutionJournal(this.options.workspaceRoot, record.id);
      await journal.append("execution.resumed", { retryFailed });
      const promise = this.drive(record, controller.signal).finally(() => {
        this.active.delete(executionId);
      });
      active.promise = promise;
      return await promise;
    } catch (error) {
      this.active.delete(executionId);
      throw error;
    }
  }

  /** Resume without waiting, for HTTP handlers that return immediately. */
  resumeInBackground(executionId: string): void {
    if (this.active.has(executionId)) return;
    void this.resume(executionId).catch(async () => {
      const record = await this.store.read(executionId).catch(() => null);
      if (!record) return;
      record.status = "failed";
      record.error = record.error ?? "Falha inesperada ao retomar o lote.";
      record.finishedAt = this.now();
      record.updatedAt = this.now();
      await this.persist(record);
    });
  }

  async cancel(executionId: string): Promise<ExecutionRecord> {
    const record = await this.requireRecord(executionId);
    const active = this.active.get(executionId);
    record.status = "cancelled";
    record.cancelledAt = this.now();
    record.finishedAt = record.cancelledAt;
    for (const task of record.tasks) {
      if (task.status === "pending" || task.status === "running") task.status = "cancelled";
    }
    await this.persist(record);
    const journal = new ExecutionJournal(this.options.workspaceRoot, record.id);
    await journal.append("execution.cancelled", {});
    active?.controller.abort();
    return record;
  }

  async get(executionId: string): Promise<ExecutionRecord | null> {
    const record = await this.store.read(executionId);
    if (!record) return null;
    await this.recover(record);
    return record;
  }

  async list(): Promise<ExecutionRecord[]> {
    const records = await this.store.list();
    for (const record of records) await this.recover(record);
    return records;
  }

  async journal(executionId: string, limit = 300) {
    return await new ExecutionJournal(this.options.workspaceRoot, executionId).read(limit);
  }

  async cleanup(retentionDays: number): Promise<string[]> {
    return await this.store.cleanup(retentionDays);
  }

  isActive(executionId: string): boolean {
    return this.active.has(executionId);
  }

  dispose(): void {
    for (const active of this.active.values()) active.controller.abort();
    this.active.clear();
  }

  private async run(record: ExecutionRecord, signal: AbortSignal): Promise<ExecutionRecord> {
    const journal = new ExecutionJournal(this.options.workspaceRoot, record.id);
    record.status = "planning";
    record.startedAt = record.startedAt ?? this.now();
    record.error = undefined;
    await this.persist(record);
    await journal.append("execution.planning", {});
    try {
      const plan = await this.options.planner.plan({ execution: record, signal, journal });
      if (signal.aborted) return await this.finishCancelled(record, journal);
      record.tasks = normalizePlan(plan);
      record.status = "running";
      await this.persist(record);
      await journal.append("execution.planned", {
        tasks: record.tasks.map((task) => ({
          id: task.id,
          title: task.title,
          dependsOn: task.dependsOn,
          expectedArtifacts: task.expectedArtifacts,
        })),
      });
      return await this.drive(record, signal);
    } catch (error) {
      if (signal.aborted) return await this.finishCancelled(record, journal);
      record.status = "failed";
      record.error = error instanceof Error ? error.message : String(error);
      record.finishedAt = this.now();
      await this.persist(record);
      await journal.append("execution.failed", { error: record.error });
      return record;
    }
  }

  private async drive(record: ExecutionRecord, signal: AbortSignal): Promise<ExecutionRecord> {
    const journal = new ExecutionJournal(this.options.workspaceRoot, record.id);
    const running = new Set<Promise<void>>();
    record.status = "running";
    await this.persist(record);

    while (!signal.aborted && !this.isCancelled(record)) {
      await this.blockDependentTasks(record, journal);
      const ready = record.tasks.filter((task) => task.status === "pending" && this.dependenciesSatisfied(task, record));
      const capacity = Math.max(0, record.maxConcurrency - running.size);
      for (const task of ready.slice(0, capacity)) {
        const promise = this.runTask(record, task, signal, journal)
          .catch(async (error) => {
            task.status = signal.aborted ? "cancelled" : "failed";
            task.error = error instanceof Error ? error.message : String(error);
            task.finishedAt = this.now();
            await this.persist(record);
          })
          .finally(() => {
            running.delete(promise);
          });
        running.add(promise);
      }
      if (running.size === 0) {
        const remaining = record.tasks.some((task) => task.status === "pending" || task.status === "running");
        if (!remaining) break;
        // Nothing is running and no pending task became ready: dependencies
        // cannot be satisfied (corrupt state or a missing dependency). Block
        // the remainder instead of spinning forever.
        for (const task of record.tasks) {
          if (task.status !== "pending") continue;
          task.status = "blocked";
          task.blockedReason = "Dependências não satisfeitas; a tarefa não pôde ser iniciada.";
          task.finishedAt = this.now();
          await journal.append("task.blocked", { reason: task.blockedReason }, task.id);
        }
        await this.persist(record);
        break;
      }
      await Promise.race(running);
      if (signal.aborted) break;
    }

    await Promise.allSettled([...running]);
    if (signal.aborted || this.isCancelled(record)) return await this.finishCancelled(record, journal);
    return await this.finalize(record, journal);
  }

  private isCancelled(record: ExecutionRecord): boolean {
    return record.status === "cancelled";
  }

  private dependenciesSatisfied(task: ExecutionTaskRecord, record: ExecutionRecord): boolean {
    return task.dependsOn.every((dependencyId) => {
      const dependency = record.tasks.find((candidate) => candidate.id === dependencyId);
      return dependency ? SUCCESSFUL_TASK_STATUSES.has(dependency.status) : false;
    });
  }

  private async blockDependentTasks(record: ExecutionRecord, journal: ExecutionJournal): Promise<void> {
    for (const task of record.tasks) {
      if (task.status !== "pending") continue;
      const failedDependency = task.dependsOn
        .map((id) => record.tasks.find((candidate) => candidate.id === id))
        .find((dependency) => dependency && (dependency.status === "failed" || dependency.status === "blocked" || dependency.status === "cancelled"));
      if (!failedDependency) continue;
      task.status = "blocked";
      task.blockedReason = `Dependência ${failedDependency.id} terminou como ${failedDependency.status}.`;
      task.finishedAt = this.now();
      await journal.append("task.blocked", { reason: task.blockedReason }, task.id);
      await this.persist(record);
    }
  }

  private async runTask(
    record: ExecutionRecord,
    task: ExecutionTaskRecord,
    signal: AbortSignal,
    journal: ExecutionJournal,
  ): Promise<void> {
    if (signal.aborted || this.isCancelled(record)) {
      task.status = "cancelled";
      return;
    }
    task.status = "running";
    task.attempts += 1;
    task.startedAt = this.now();
    task.finishedAt = undefined;
    task.error = undefined;
    task.blockedReason = undefined;
    task.validationStatus = undefined;
    await this.persist(record);
    await journal.append("task.started", { title: task.title, attempt: task.attempts }, task.id);

    let result: TaskExecutionResult | null = null;
    try {
      result = await this.options.executor.execute({ execution: record, task, signal, journal });
    } catch (error) {
      await this.handleTaskFailure(record, task, error, signal, journal);
      return;
    }

    if (signal.aborted || this.isCancelled(record)) {
      task.status = "cancelled";
      task.finishedAt = this.now();
      await this.persist(record);
      return;
    }
    if (result.sessionId) task.sessionId = result.sessionId;
    if (result.warnings?.length) task.warnings.push(...result.warnings);

    const blocked = result.blocked === true;
    if (blocked) {
      task.status = "blocked";
      task.blockedReason = result.output?.trim() || "A tarefa encontrou uma operação não autorizada.";
      task.finishedAt = this.now();
      await this.persist(record);
      await journal.append("task.blocked", { reason: task.blockedReason }, task.id);
      return;
    }

    const validation = await this.validateTaskArtifacts(record, task, result);
    task.validationStatus = validation.status;
    task.artifacts = validation.artifacts;
    const unauthorized = validation.issues.find((issue) => issue.code === "artifact_outside_allowed_directory");
    await journal.append("task.validated", {
      status: validation.status,
      artifacts: validation.artifacts.map((artifact) => ({
        path: artifact.path,
        type: artifact.type,
        bytes: artifact.bytes,
        status: artifact.status,
      })),
      issues: validation.issues,
    }, task.id);

    if (unauthorized) {
      task.status = "blocked";
      task.blockedReason = unauthorized.message;
      task.finishedAt = this.now();
      await this.persist(record);
      await journal.append("task.blocked", { reason: task.blockedReason }, task.id);
      return;
    }
    if (validation.status === "failed") {
      const errorMessage = validation.issues.find((issue) => issue.severity === "error")?.message ?? "Validação do artefato falhou.";
      if (result.retryable === false || task.attempts >= record.maxAttempts) {
        task.status = "failed";
        task.error = errorMessage;
        task.finishedAt = this.now();
        await this.persist(record);
        await journal.append("task.failed", { error: task.error, attempt: task.attempts }, task.id);
        return;
      }
      task.status = "pending";
      task.error = errorMessage;
      await this.persist(record);
      await journal.append("task.retry", { attempt: task.attempts, reason: errorMessage }, task.id);
      return;
    }

    const denied = await this.deniedServicePermissions(journal, task);
    if (denied.length > 0) {
      task.warnings.push(
        `Operações não autorizadas foram registradas: ${denied.map((entry) => entry.operation).join(", ")}.`,
      );
      if (record.onUnauthorized === "fail-task") {
        task.status = "blocked";
        task.blockedReason = task.warnings.at(-1);
        task.finishedAt = this.now();
        await this.persist(record);
        await journal.append("task.blocked", { reason: task.blockedReason }, task.id);
        return;
      }
    }

    task.status = validation.status === "completed_with_warnings" || denied.length > 0
      ? "completed_with_warnings"
      : "completed";
    task.finishedAt = this.now();
    await this.persist(record);
    await journal.append(task.status === "completed" ? "task.completed" : "task.completed_with_warnings", {
      artifacts: task.artifacts.map((artifact) => artifact.path),
    }, task.id);
  }

  private async usedSkillNames(journal: ExecutionJournal): Promise<Set<string>> {
    const entries = await journal.read(1000);
    const names = new Set<string>();
    for (const entry of entries) {
      if (entry.type !== "tool.started" || !isRecord(entry.data)) continue;
      if (entry.data.tool !== "skill" || typeof entry.data.skill !== "string") continue;
      if (entry.data.skill.trim()) names.add(entry.data.skill.trim());
    }
    return names;
  }

  private async deniedServicePermissions(
    journal: ExecutionJournal,
    task: ExecutionTaskRecord,
  ): Promise<Array<{ operation: string; reason: string }>> {
    const entries = await journal.read(500);
    const since = task.startedAt ?? 0;
    return entries.flatMap((entry) => {
      if (entry.type !== "permission.decision" || entry.taskId !== task.id || entry.at < since) return [];
      if (!isRecord(entry.data) || entry.data.decision !== "deny") return [];
      return [{
        operation: typeof entry.data.operation === "string" ? entry.data.operation : "operation",
        reason: typeof entry.data.reason === "string" ? entry.data.reason : "denied by autonomy policy",
      }];
    });
  }

  private async handleTaskFailure(
    record: ExecutionRecord,
    task: ExecutionTaskRecord,
    error: unknown,
    signal: AbortSignal,
    journal: ExecutionJournal,
  ): Promise<void> {
    if (signal.aborted) {
      task.status = "cancelled";
      task.finishedAt = this.now();
      await this.persist(record);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof AutonomyTaskBlockedError || /permission|not authorized|não autoriz|negad|denied/i.test(message)) {
      task.status = "blocked";
      task.blockedReason = message;
      task.finishedAt = this.now();
      await this.persist(record);
      await journal.append("task.blocked", { reason: message }, task.id);
      return;
    }
    if (task.attempts < record.maxAttempts) {
      task.status = "pending";
      task.error = message;
      await this.persist(record);
      await journal.append("task.retry", { attempt: task.attempts, reason: message }, task.id);
      return;
    }
    task.status = "failed";
    task.error = message;
    task.finishedAt = this.now();
    await this.persist(record);
    await journal.append("task.failed", { error: message, attempt: task.attempts }, task.id);
  }

  private async validateTaskArtifacts(
    record: ExecutionRecord,
    task: ExecutionTaskRecord,
    result: TaskExecutionResult,
  ): Promise<{ status: "validated" | "completed_with_warnings" | "failed"; artifacts: ExecutionArtifact[]; issues: ArtifactIssue[] }> {
    const candidates = new Map<string, ArtifactExpectation | undefined>();
    for (const artifact of result.artifacts ?? []) {
      if (!artifact.path?.trim()) continue;
      candidates.set(resolvePolicyPath(this.options.workspaceRoot, artifact.path), artifact.expectation);
    }

    let missingExpectation = false;
    for (const expectation of task.expectedArtifacts) {
      if (expectation.path) {
        candidates.set(resolvePolicyPath(this.options.workspaceRoot, expectation.path), expectation);
        continue;
      }
      if (expectation.directory) {
        const directory = resolvePolicyPath(this.options.workspaceRoot, expectation.directory);
        const types = expectation.type ? [expectation.type] : record.artifactTypes;
        const discovered = await discoverArtifacts(directory, task.startedAt ?? record.startedAt ?? 0, types);
        if (discovered.length === 0) {
          missingExpectation = true;
          candidates.set(join(directory, `missing-${expectation.type ?? "artifact"}`), expectation);
        } else {
          for (const path of discovered) candidates.set(path, { ...expectation, path });
        }
      }
    }

    if (task.expectedArtifacts.length === 0 && candidates.size === 0 && record.destination) {
      const types = record.artifactTypes.length ? record.artifactTypes : ["any"];
      const discovered = await discoverArtifacts(record.destination, task.startedAt ?? record.startedAt ?? 0, types);
      for (const path of discovered) candidates.set(path, undefined);
    }

    const validations: ExecutionArtifact[] = [];
    const issues: ArtifactIssue[] = [];
    for (const [path, expectation] of candidates) {
      const validation = await validateArtifact(path, expectation ?? {});
      const outside = !record.allowedDirectories.some((directory) => isPathInside(directory, path));
      const artifactIssues = outside
        ? [...validation.issues, { severity: "error" as const, code: "artifact_outside_allowed_directory", message: `Artefato fora dos diretórios autorizados: ${path}` }]
        : validation.issues;
      if (!artifactTypeAllowed({ artifactTypes: record.artifactTypes }, path)) {
        artifactIssues.push({ severity: "error", code: "artifact_type_not_authorized", message: `Tipo de artefato não autorizado: ${artifactTypeFromPath(path)}` });
      }
      const finalValidation: ExecutionArtifact = {
        ...validation,
        taskId: task.id,
        issues: artifactIssues,
        status: artifactIssues.some((issue) => issue.severity === "error")
          ? "failed"
          : artifactIssues.some((issue) => issue.severity === "warning")
            ? "completed_with_warnings"
            : "validated",
      };
      validations.push(finalValidation);
      issues.push(...artifactIssues);
      await new ExecutionJournal(this.options.workspaceRoot, record.id).append("artifact.validated", {
        artifact: {
          path: finalValidation.path,
          type: finalValidation.type,
          bytes: finalValidation.bytes,
          status: finalValidation.status,
        },
      }, task.id);
    }

    if (missingExpectation) {
      issues.push({ severity: "error", code: "artifact_missing", message: "Nenhum artefato esperado foi encontrado no diretório autorizado." });
    }
    if (validations.length === 0) {
      if (task.expectedArtifacts.length > 0) {
        issues.push({ severity: "error", code: "no_artifacts", message: "A tarefa terminou sem produzir artefatos." });
      } else if (result.artifactsOptional) {
        return { status: "validated", artifacts: [], issues };
      } else {
        task.warnings.push("A tarefa não declarou artefatos esperados e nenhum arquivo novo foi encontrado.");
        return { status: "completed_with_warnings", artifacts: [], issues };
      }
    }
    const summary = summarizeArtifactValidations(validations);
    return {
      status: summary.status,
      artifacts: validations,
      issues: issues.length ? issues : summary.issues,
    };
  }

  private async finishCancelled(record: ExecutionRecord, journal: ExecutionJournal): Promise<ExecutionRecord> {
    record.status = "cancelled";
    record.cancelledAt = record.cancelledAt ?? this.now();
    record.finishedAt = record.finishedAt ?? this.now();
    for (const task of record.tasks) {
      if (task.status === "pending" || task.status === "running") {
        task.status = "cancelled";
        task.finishedAt = task.finishedAt ?? this.now();
      }
    }
    await this.persist(record);
    await journal.append("execution.finished", { status: record.status });
    return record;
  }

  private async finalize(record: ExecutionRecord, journal: ExecutionJournal): Promise<ExecutionRecord> {
    const usedSkills = await this.usedSkillNames(journal);
    for (const skill of record.skills) {
      if (usedSkills.has(skill.name)) skill.used = true;
    }
    for (const skillName of usedSkills) {
      if (!record.skills.some((skill) => skill.name === skillName)) {
        record.skills.push({ name: skillName, used: true });
      }
    }
    const completed = record.tasks.filter((task) => SUCCESSFUL_TASK_STATUSES.has(task.status));
    const failed = record.tasks.filter((task) => task.status === "failed" || task.status === "blocked");
    if (record.tasks.every((task) => task.status === "cancelled")) {
      record.status = "cancelled";
    } else if (completed.length === 0) {
      record.status = "failed";
      record.error = record.error ?? "Nenhuma tarefa foi concluída.";
    } else if (failed.length > 0 || completed.some((task) => task.status === "completed_with_warnings")) {
      record.status = "completed_with_warnings";
    } else {
      record.status = "completed";
    }
    record.finishedAt = this.now();
    await this.persist(record);
    await journal.append("execution.finished", {
      status: record.status,
      tasks: record.tasks.map((task) => ({ id: task.id, title: task.title, status: task.status, artifacts: task.artifacts.map((artifact) => artifact.path) })),
    });
    return record;
  }

  private async recover(record: ExecutionRecord): Promise<void> {
    if (this.active.has(record.id) || processActiveExecutions.has(record.id)) return;
    if (!["planning", "running", "pending"].includes(record.status)) return;
    if (record.startedAt === undefined) return;
    record.interrupted = true;
    record.status = "paused";
    record.warnings.push("A execução foi interrompida antes de terminar. Retome para continuar.");
    for (const task of record.tasks) {
      if (task.status === "running") {
        task.status = "pending";
        task.warnings.push("Retomada após interrupção do processo.");
      }
    }
    await this.persist(record);
    await new ExecutionJournal(this.options.workspaceRoot, record.id).append("execution.interrupted", {});
  }

  private async requireRecord(executionId: string): Promise<ExecutionRecord> {
    const record = await this.store.read(executionId);
    if (!record) throw new Error(`Execução não encontrada: ${executionId}`);
    return record;
  }

  private async persist(record: ExecutionRecord): Promise<void> {
    record.updatedAt = this.now();
    const snapshot = structuredClone(record);
    const next = this.persistChain.then(() => this.store.write(snapshot));
    this.persistChain = next.then(
      () => undefined,
      () => undefined,
    );
    await next;
  }
}
