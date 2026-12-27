import { stat } from "node:fs/promises";
import { basename } from "node:path";

import type {
  ScheduledTaskFallbackCode,
  ScheduledTaskFile,
  ScheduledTaskIssue,
  ScheduledTaskModel,
  ScheduledTaskOrigin,
} from "@openwork/types/scheduled-tasks";

import {
  autonomyDenialFeedback,
  defaultAutonomyPolicy,
  evaluateAutonomyPermission,
  MAX_DENIAL_FEEDBACK,
  removeAutonomySessionPolicy,
  resolvePolicyPath,
  writeAutonomySessionPolicy,
  type AutonomyPolicy,
} from "../autonomy-policy.js";
import { discoverArtifacts } from "../execution-orchestrator.js";
import {
  runAutonomyTurn,
  type AutonomyEngine,
  type AutonomyPromptFile,
  type AutonomySessionRule,
} from "../execution-runner.js";
import type {
  ExecutionRunnerContext,
  ExecutionTaskExecutor,
  ExecutionTaskRecord,
  TaskExecutionResult,
} from "../execution-types.js";
import { classifyModelUnavailability } from "./policy.js";

export type EngineProvider = {
  id: string;
  name: string;
  baseUrl: string | null;
  models: string[];
  connected: boolean;
};

export type EnginePermission = {
  id: string;
  sessionID: string;
  permission: string;
  patterns: string[];
  metadata: Record<string, unknown>;
  /** The tool call that asked. */
  callID?: string;
};

export type EngineQuestion = { id: string; sessionID: string };

/** Everything the scheduler needs from the engine of one workspace. */
export interface ScheduledTaskEngine extends AutonomyEngine {
  /** `null` when the session no longer exists. */
  session(id: string): Promise<{ id: string; parentID: string | null; archived: boolean } | null>;
  providers(): Promise<EngineProvider[]>;
  pendingRequests(sessionId: string): Promise<{ permissions: EnginePermission[]; questions: EngineQuestion[] }>;
  /** A refusal with `message` lets the model go on without the operation. */
  replyPermission(sessionId: string, requestId: string, reply: "once" | "reject", message?: string): Promise<void>;
  rejectQuestion(sessionId: string, requestId: string): Promise<void>;
  /** Names of the MCP servers, whose tools may reach the outside. */
  connectors?(): Promise<string[]>;
  /** What the engine configuration says about tools, in its own order. */
  toolRules?(): Promise<AutonomySessionRule[]>;
  /** Conversations answering right now; those waiting for the person are left out. */
  busySessions?(): Promise<Array<{ id: string; providerID: string | null }>>;
}

/** Verdict given right before anything is sent to a model. */
export type ModelInspection =
  | { kind: "ok"; origin: ScheduledTaskOrigin }
  | { kind: "blocked"; origin: ScheduledTaskOrigin; issue: ScheduledTaskIssue }
  | { kind: "unavailable"; code: Exclude<ScheduledTaskFallbackCode, "policy_blocked">; message: string }
  | { kind: "engine_error"; message: string };

export class ScheduledRunError extends Error {
  constructor(
    readonly kind: "blocked" | "failed",
    readonly issue: ScheduledTaskIssue,
    /** What was away, when the failure says nothing about the prompt. */
    readonly unavailable: "model" | "engine" | null = null,
  ) {
    super(issue.message);
    this.name = "ScheduledRunError";
  }
}

export type ScheduledRunOutcome = {
  text: string;
  files: ScheduledTaskFile[];
  finishReason: string | null;
};

export type ScheduledPromptExecutorOptions = {
  engine: ScheduledTaskEngine;
  workspaceRoot: string;
  parentSessionId: string;
  sessionTitle: string;
  model: ScheduledTaskModel;
  fallbackModel: ScheduledTaskModel | null;
  inspectModel: (model: ScheduledTaskModel, role: "model" | "fallback") => Promise<ModelInspection>;
  /** Waits for a free slot of the model provider (and of the browser, if used). */
  acquireSlot: (model: ScheduledTaskModel, origin: ScheduledTaskOrigin, signal: AbortSignal) => Promise<() => void>;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  retryDelaysMs: readonly number[];
  onModel: (model: ScheduledTaskModel) => void;
  onFallback: (reason: { code: ScheduledTaskFallbackCode; message: string }) => void;
  onAttempt: () => void;
  onSession: (sessionId: string) => void;
  onWaiting: (waiting: boolean) => void;
  /** Continues a conversation instead of creating one. */
  sessionId?: string | null;
  sessionRules?: AutonomySessionRule[];
  files?: AutonomyPromptFile[];
  writablePaths?: string[];
  protectedPaths?: string[];
  /** Refuses tools before the engine asks, so one refusal does not take the others. */
  guardTools?: boolean;
  /** Replaces the search for files the conversation mentions. */
  listFiles?: () => Promise<ScheduledTaskFile[]>;
  settledPolls?: number;
  portuguese?: boolean;
  onProviderRetry?: (message: string) => void;
  turnTimeoutMs?: number;
  idleTimeoutMs?: number;
  pollIntervalMs?: number;
  retryTimeoutMs?: number;
  startTimeoutMs?: number;
};

const REQUEST_GRACE_POLLS = 2;
/** Times a conversation cut short by a refusal is asked to finish. */
const MAX_CONTINUATIONS = 3;

/** A refusal can end the turn and take other requests made with it. */
function continuationPrompt(portuguese: boolean): string {
  return portuguese
    ? "Uma operação foi recusada e a resposta parou no meio. Ninguém vai autorizá-la nem responder perguntas. Outros pedidos feitos ao mesmo tempo podem ter sido recusados junto: repita somente os autorizados. Não tente contornar a recusa. Termine o que for possível e escreva a resposta final em texto, dizendo o que ficou de fora."
    : "An operation was refused and the answer stopped halfway. Nobody will authorize it or answer questions. Other requests made at the same time may have been refused with it: repeat only the authorized ones. Do not try to work around the refusal. Finish what is possible and write the final answer as text, saying what was left out.";
}

/**
 * Runs one literal prompt in a child conversation of the task session. No LLM
 * planner is involved. The fallback model is tried only when the main one is
 * unavailable (or forbidden by policy before anything was sent).
 */
export class ScheduledPromptExecutor implements ExecutionTaskExecutor {
  outcome: ScheduledRunOutcome | null = null;
  error: ScheduledRunError | null = null;
  private sessionId: string | null = null;
  private waiting = false;
  private denials = 0;
  private readonly requestPolls = new Map<string, number>();
  private readonly parents = new Map<string, string | null>();

  constructor(private readonly options: ScheduledPromptExecutorOptions) {}

  async execute(context: ExecutionRunnerContext & { task: ExecutionTaskRecord }): Promise<TaskExecutionResult> {
    try {
      const outcome = await this.runWithFallback(context);
      this.outcome = outcome;
      return {
        ...(this.sessionId ? { sessionId: this.sessionId } : {}),
        output: outcome.text,
        artifactsOptional: true,
        retryable: false,
        warnings: outcome.finishReason === "length" ? ["O modelo atingiu o limite de saída antes de terminar."] : [],
      };
    } catch (error) {
      if (error instanceof ScheduledRunError) this.error = error;
      throw error;
    } finally {
      this.setWaiting(false);
      if (this.sessionId) {
        await removeAutonomySessionPolicy(this.options.workspaceRoot, this.sessionId).catch(() => undefined);
      }
    }
  }

  private async runWithFallback(
    context: ExecutionRunnerContext & { task: ExecutionTaskRecord },
  ): Promise<ScheduledRunOutcome> {
    const { model, fallbackModel } = this.options;
    const first = await this.tryModel(model, "model", context);
    if (first.kind === "done") return first.outcome;
    if (!fallbackModel || !first.fallback) {
      throw new ScheduledRunError(
        first.blocked ? "blocked" : "failed",
        first.issue,
        first.fallback ? "model" : "engine",
      );
    }
    this.options.onFallback(first.fallback);
    const second = await this.tryModel(fallbackModel, "fallback", context);
    if (second.kind === "done") return second.outcome;
    // The main model being blocked is what the person has to act on.
    const issue = first.blocked && second.blocked ? first.issue : second.issue;
    throw new ScheduledRunError(second.blocked && first.blocked ? "blocked" : "failed", issue);
  }

  private async tryModel(
    model: ScheduledTaskModel,
    role: "model" | "fallback",
    context: ExecutionRunnerContext & { task: ExecutionTaskRecord },
  ): Promise<
    | { kind: "done"; outcome: ScheduledRunOutcome }
    | {
        kind: "unavailable";
        blocked: boolean;
        issue: ScheduledTaskIssue;
        fallback: { code: ScheduledTaskFallbackCode; message: string } | null;
      }
  > {
    const { signal } = context;
    let release: (() => void) | null = null;
    let issue: ScheduledTaskIssue = { code: "engine_unavailable", message: "O motor do Rocket não respondeu." };
    let fallback: { code: ScheduledTaskFallbackCode; message: string } | null = null;
    try {
      for (let attempt = 0; attempt <= this.options.retryDelaysMs.length; attempt += 1) {
        if (attempt > 0) await this.options.sleep(this.options.retryDelaysMs[attempt - 1]!, signal);
        if (signal.aborted) throw new Error("aborted");

        let inspection = await this.options.inspectModel(model, role);
        if (inspection.kind === "ok" && !release) {
          release = await this.options.acquireSlot(model, inspection.origin, signal);
          // The policy may have changed while the run waited in the queue.
          inspection = await this.options.inspectModel(model, role);
        }
        if (inspection.kind === "blocked") {
          return {
            kind: "unavailable",
            blocked: true,
            issue: inspection.issue,
            fallback: { code: "policy_blocked", message: inspection.issue.message },
          };
        }
        this.options.onAttempt();
        if (inspection.kind === "unavailable") {
          issue = { code: inspection.code, message: inspection.message };
          fallback = { code: inspection.code, message: inspection.message };
          continue;
        }
        if (inspection.kind === "engine_error") {
          issue = { code: "engine_unavailable", message: inspection.message };
          fallback = null;
          continue;
        }

        let sessionId: string;
        try {
          sessionId = await this.ensureSession(context);
        } catch (error) {
          issue = { code: "engine_unavailable", message: error instanceof Error ? error.message : String(error) };
          fallback = null;
          continue;
        }
        this.options.onModel(model);
        const ask = (text: string, files: AutonomyPromptFile[]) => runAutonomyTurn(this.options.engine, {
          sessionId,
          text,
          ...(files.length ? { files } : {}),
          model,
          signal,
          timeoutMs: this.options.turnTimeoutMs ?? 12 * 60 * 60 * 1000,
          idleTimeoutMs: this.options.idleTimeoutMs ?? 30 * 60 * 1000,
          pollIntervalMs: this.options.pollIntervalMs ?? 1_000,
          retryTimeoutMs: this.options.retryTimeoutMs ?? 5 * 60 * 1000,
          startTimeoutMs: this.options.startTimeoutMs ?? 60 * 1000,
          ...(this.options.settledPolls === undefined ? {} : { settledPolls: this.options.settledPolls }),
          ...(this.options.onProviderRetry ? { onProviderRetry: this.options.onProviderRetry } : {}),
          onPoll: () => this.handleRequests(sessionId, context),
        });
        let turn = await ask(context.task.prompt, this.options.files ?? []);
        // Only a refusal ends a turn on a tool call. The person's own is final.
        for (let count = 0; count < MAX_CONTINUATIONS && context.execution.mode === "fully"; count += 1) {
          if (turn.error || turn.aborted || signal.aborted || turn.finishReason !== "tool-calls") break;
          turn = await ask(continuationPrompt(this.options.portuguese === true), []);
        }
        if (turn.aborted || signal.aborted) throw new Error("aborted");
        await context.journal.append("task.turn", {
          sessionId,
          model: `${model.providerID}/${model.modelID}`,
          finishReason: turn.finishReason,
          textLength: turn.text.length,
          ...(turn.error ? { error: turn.error } : {}),
        }, context.task.id);
        if (!turn.error) {
          return {
            kind: "done",
            outcome: {
              text: turn.text,
              finishReason: turn.finishReason,
              files: this.options.listFiles
                ? await this.options.listFiles()
                : await this.collectFiles(sessionId, context.task.startedAt ?? Date.now()),
            },
          };
        }
        if (turn.errorDetail?.name === "MessageAbortedError") {
          throw new ScheduledRunError("failed", { code: "stopped", message: "A execução foi interrompida na conversa." });
        }
        if (turn.errorDetail?.name === "EnginePromptError" || turn.errorDetail?.name === "EngineNotStarted") {
          issue = { code: "engine_unavailable", message: turn.error };
          fallback = null;
          continue;
        }
        const unavailable = classifyModelUnavailability(turn.errorDetail);
        if (!unavailable) {
          throw new ScheduledRunError("failed", {
            code: turn.timedOut ? "timed_out" : "execution_failed",
            message: turn.error,
          });
        }
        issue = unavailable;
        fallback = unavailable;
        // The engine already retried for the whole tolerance period.
        if (turn.errorDetail?.name === "ProviderRetryTimeout") break;
      }
      return { kind: "unavailable", blocked: false, issue, fallback };
    } finally {
      release?.();
    }
  }

  private policy(context: ExecutionRunnerContext & { task: ExecutionTaskRecord }): AutonomyPolicy {
    const { execution, task } = context;
    return defaultAutonomyPolicy(execution.mode, this.options.workspaceRoot, {
      operations: execution.operations,
      allowedDirectories: execution.allowedDirectories,
      artifactTypes: execution.artifactTypes,
      onUnauthorized: execution.onUnauthorized,
      allowQuestions: execution.allowQuestions,
      allowedCommands: execution.allowedCommands,
      packs: execution.packs ?? [],
      ...(this.options.guardTools ? { guardTools: true } : {}),
      maxAttempts: 1,
      maxConcurrency: 1,
      ...(this.options.writablePaths ? { writablePaths: this.options.writablePaths } : {}),
      ...(this.options.protectedPaths ? { protectedPaths: this.options.protectedPaths } : {}),
      executionId: execution.id,
      taskId: task.id,
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
  }

  /** Attempts share one conversation, so a retry sees what was already done. */
  private async ensureSession(context: ExecutionRunnerContext & { task: ExecutionTaskRecord }): Promise<string> {
    if (this.sessionId) return this.sessionId;
    const id = this.options.sessionId
      ?? await this.options.engine.createSession(
        this.options.sessionTitle,
        this.options.parentSessionId,
        this.options.sessionRules,
      );
    await writeAutonomySessionPolicy(this.options.workspaceRoot, id, this.policy(context), { global: true });
    this.sessionId = id;
    this.options.onSession(id);
    return id;
  }

  private setWaiting(waiting: boolean): void {
    if (this.waiting === waiting) return;
    this.waiting = waiting;
    this.options.onWaiting(waiting);
  }

  private async belongsToRun(sessionId: string, runSessionId: string): Promise<boolean> {
    let current: string | null = sessionId;
    for (let depth = 0; current && depth < 8; depth += 1) {
      if (current === runSessionId) return true;
      if (!this.parents.has(current)) {
        const session: { parentID: string | null } | null = await this.options.engine.session(current);
        this.parents.set(current, session?.parentID ?? null);
      }
      current = this.parents.get(current) ?? null;
    }
    return false;
  }

  /** The engine asks with pieces of a command; the packs need all of it. */
  private async commandOf(request: EnginePermission): Promise<Record<string, unknown>> {
    if (!request.callID) return {};
    const messages = await this.options.engine.messages(request.sessionID).catch(() => []);
    for (const message of messages as Array<{ parts?: Array<{ callID?: unknown; state?: { input?: Record<string, unknown> } }> }>) {
      const input = message.parts?.find((part) => part.callID === request.callID)?.state?.input;
      if (typeof input?.command === "string") return { command: input.command, workdir: input.workdir };
    }
    return {};
  }

  /**
   * The autonomy plugin answers permissions of the run conversation. This is
   * the unattended counterpart for what it does not reach: conversations of
   * subagents and questions nobody is there to answer. Returns true while the
   * run waits for the person.
   */
  private async handleRequests(
    runSessionId: string,
    context: ExecutionRunnerContext & { task: ExecutionTaskRecord },
  ): Promise<boolean> {
    const { engine, workspaceRoot } = this.options;
    const pending = await engine.pendingRequests(runSessionId);
    const seen = new Set<string>();
    let waiting = false;
    const policy = this.policy(context);

    for (const request of pending.permissions) {
      if (!await this.belongsToRun(request.sessionID, runSessionId)) continue;
      seen.add(request.id);
      const polls = (this.requestPolls.get(request.id) ?? 0) + 1;
      this.requestPolls.set(request.id, polls);
      const decision = evaluateAutonomyPermission(policy, {
        type: request.permission,
        pattern: request.patterns,
        metadata: {
          ...request.metadata,
          ...(request.patterns.length ? { patterns: request.patterns } : {}),
          ...(request.permission === "bash" ? await this.commandOf(request) : {}),
        },
      }, workspaceRoot);
      if (decision.action === "ask") {
        waiting = true;
        continue;
      }
      // Leave the plugin the first chance to answer.
      if (polls <= REQUEST_GRACE_POLLS) continue;
      if (decision.action === "allow") await engine.replyPermission(runSessionId, request.id, "once");
      else {
        this.denials += 1;
        await engine.replyPermission(
          runSessionId,
          request.id,
          "reject",
          this.denials <= MAX_DENIAL_FEEDBACK ? autonomyDenialFeedback(decision) : undefined,
        );
      }
      await context.journal.append("permission.decision", {
        sessionID: request.sessionID,
        permission: request.permission,
        operation: decision.operation,
        decision: decision.action,
        reason: decision.reason,
        paths: decision.paths,
        ...(decision.packs?.length ? { packs: decision.packs } : {}),
        ...(decision.wanted ? { wanted: decision.wanted } : {}),
        ...(decision.fault ? { fault: decision.fault } : {}),
      }, context.task.id);
    }

    for (const question of pending.questions) {
      if (!await this.belongsToRun(question.sessionID, runSessionId)) continue;
      seen.add(question.id);
      const polls = (this.requestPolls.get(question.id) ?? 0) + 1;
      this.requestPolls.set(question.id, polls);
      if (polls <= REQUEST_GRACE_POLLS) continue;
      if (policy.mode === "semi") {
        waiting = true;
        continue;
      }
      await engine.rejectQuestion(runSessionId, question.id);
      await context.journal.append("permission.decision", {
        sessionID: question.sessionID,
        permission: "question",
        operation: "question",
        decision: "deny",
        reason: "scheduled executions do not wait for answers in fully autonomous mode",
      }, context.task.id);
    }

    for (const id of this.requestPolls.keys()) if (!seen.has(id)) this.requestPolls.delete(id);
    this.setWaiting(waiting);
    return waiting;
  }

  /**
   * Files the run created or changed: recent files the conversation mentions.
   * A file the person saved meanwhile is not mentioned, so it is left out.
   */
  private async collectFiles(sessionId: string, since: number): Promise<ScheduledTaskFile[]> {
    const messages = await this.options.engine.messages(sessionId).catch(() => []);
    const paths = new Set<string>();
    for (const message of messages) {
      const parts = isRecord(message) && Array.isArray(message.parts) ? message.parts : [];
      for (const part of parts) {
        if (!isRecord(part) || part.type !== "tool" || !isRecord(part.state) || part.state.status !== "completed") continue;
        if (typeof part.tool !== "string" || !/write|edit|patch|create|export|download|save/i.test(part.tool)) continue;
        const input = isRecord(part.state.input) ? part.state.input : {};
        for (const key of ["filePath", "filepath", "path", "outputPath", "destinationPath"]) {
          const value = input[key];
          if (typeof value === "string" && value.trim()) paths.add(resolvePolicyPath(this.options.workspaceRoot, value.trim()));
        }
      }
    }
    const transcript = JSON.stringify(messages);
    for (const path of await discoverArtifacts(this.options.workspaceRoot, since, ["any"], 200)) {
      if (transcript.includes(JSON.stringify(basename(path)).slice(1, -1))) paths.add(path);
    }
    const files: ScheduledTaskFile[] = [];
    for (const path of paths) {
      const info = await stat(path).catch(() => null);
      if (info?.isFile() && info.mtimeMs + 2_000 >= since) files.push({ path, bytes: info.size });
      if (files.length >= 50) break;
    }
    return files;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
