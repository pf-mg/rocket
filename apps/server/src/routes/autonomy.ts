import { installedPrograms } from "../command-packs.js";
import { ApiError } from "../errors.js";
import { recordAudit } from "../audit.js";
import { shortId } from "../utils.js";
import {
  autoQuestionAnswers,
  autonomyPolicyFromConfig,
  autonomyStoragePath,
  autonomyDenialFeedback,
  evaluateAutonomyPermission,
  isAutonomyMode,
  readAutonomyConfig,
  readAutonomySessionPolicy,
  removeAutonomySessionPolicy,
  writeAutonomyConfig,
  writeAutonomySessionPolicy,
  type AutonomyMode,
} from "../autonomy-policy.js";
import { ExecutionOrchestrator } from "../execution-orchestrator.js";
import {
  OpenCodeExecutionPlanner,
  OpenCodeTaskExecutor,
  type AutonomyEngine,
} from "../execution-runner.js";
import type { ExecutionCreateInput } from "../execution-types.js";
import type { ServerConfig, TokenScope, WorkspaceInfo } from "../types.js";
import { addRoute, type RequestContext, type Route } from "./registry.js";

type JsonResponse = (data: unknown, status?: number) => Response;
type ReadJsonBody = (request: Request) => Promise<Record<string, unknown>>;

export interface RegisterAutonomyRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  jsonResponse: JsonResponse;
  readJsonBody: ReadJsonBody;
  ensureWritable: (config: ServerConfig) => void;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
  resolveWorkspace: (config: ServerConfig, id: string) => Promise<WorkspaceInfo>;
  createEngine: (workspace: WorkspaceInfo) => AutonomyEngine;
  /** Conversations whose policy belongs to a scheduled run in progress. */
  isScheduledRunSession?: (sessionId: string) => boolean;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return [...new Set(value.flatMap((entry) => (typeof entry === "string" && entry.trim() ? [entry.trim()] : [])))];
}

function numberOrUndefined(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readMode(value: unknown, fallback: AutonomyMode): AutonomyMode {
  return isAutonomyMode(value) ? value : fallback;
}

function readModel(value: unknown): ExecutionCreateInput["model"] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const providerID = typeof record.providerID === "string" ? record.providerID.trim() : "";
  const modelID = typeof record.modelID === "string" ? record.modelID.trim() : "";
  if (!providerID || !modelID) return undefined;
  return {
    providerID,
    modelID,
    ...(typeof record.variant === "string" ? { variant: record.variant } : {}),
  };
}

export function registerAutonomyRoutes(options: RegisterAutonomyRoutesOptions): void {
  const { routes, config } = options;
  const orchestrators = new Map<string, ExecutionOrchestrator>();

  const orchestratorFor = (workspace: WorkspaceInfo): ExecutionOrchestrator => {
    const existing = orchestrators.get(workspace.id);
    if (existing) return existing;
    const engine = options.createEngine(workspace);
    const orchestrator = new ExecutionOrchestrator({
      workspaceRoot: workspace.path,
      workspaceId: workspace.id,
      planner: new OpenCodeExecutionPlanner({ engine, workspaceRoot: workspace.path }),
      executor: new OpenCodeTaskExecutor({ engine, workspaceRoot: workspace.path }),
    });
    orchestrators.set(workspace.id, orchestrator);
    return orchestrator;
  };

  addRoute(routes, "GET", "/workspace/:id/autonomy", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const autonomy = await readAutonomyConfig(workspace.path);
    return options.jsonResponse({
      config: autonomy,
      workspaceId: workspace.id,
      storagePath: autonomyStoragePath(workspace.path),
      programs: installedPrograms(),
    });
  });

  addRoute(routes, "PUT", "/workspace/:id/autonomy/config", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const autonomy = await writeAutonomyConfig(workspace.path, body);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "autonomy.config.write",
      target: autonomyStoragePath(workspace.path),
      summary: "Updated the workspace autonomy policy",
      timestamp: Date.now(),
    });
    return options.jsonResponse({
      config: autonomy,
      workspaceId: workspace.id,
      storagePath: autonomyStoragePath(workspace.path),
      programs: installedPrograms(),
    });
  });

  addRoute(routes, "PUT", "/workspace/:id/autonomy/sessions/:sessionId", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    if (!isAutonomyMode(body.mode)) {
      throw new ApiError(400, "autonomy_invalid_mode", "Mode must be supervised, semi or fully");
    }
    const sessionId = ctx.params.sessionId?.trim();
    if (!sessionId) throw new ApiError(400, "autonomy_session_required", "Session id is required");
    // Opening the conversation of a run must not replace what the task allows.
    if (options.isScheduledRunSession?.(sessionId)) {
      throw new ApiError(409, "autonomy_scheduled_run", "A scheduled task controls this session until its run ends");
    }
    if (body.mode === "supervised") {
      await removeAutonomySessionPolicy(workspace.path, sessionId);
      return options.jsonResponse({ mode: body.mode, sessionId });
    }
    const autonomy = await readAutonomyConfig(workspace.path);
    const policy = autonomyPolicyFromConfig(autonomy, body.mode, workspace.path, {
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    await writeAutonomySessionPolicy(workspace.path, sessionId, policy, { global: true });
    return options.jsonResponse({
      mode: body.mode,
      sessionId,
      policy: {
        mode: policy.mode,
        operations: policy.operations,
        allowedDirectories: policy.allowedDirectories,
        artifactTypes: policy.artifactTypes,
        onUnauthorized: policy.onUnauthorized,
        expiresAt: policy.expiresAt,
      },
    });
  });

  addRoute(routes, "GET", "/workspace/:id/autonomy/executions", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const executions = await orchestratorFor(workspace).list();
    return options.jsonResponse({ executions });
  });

  addRoute(routes, "POST", "/workspace/:id/autonomy/executions", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) throw new ApiError(400, "autonomy_prompt_required", "The execution prompt is required");
    const autonomy = await readAutonomyConfig(workspace.path);
    const mode = readMode(body.mode, autonomy.defaultMode);
    if (mode === "supervised") {
      throw new ApiError(
        400,
        "autonomy_supervised_is_interactive",
        "Supervised mode runs as a normal interactive conversation; choose semi or fully autonomous for a background execution",
      );
    }
    const destination = typeof body.destination === "string" ? body.destination.trim() : "";
    const allowedDirectories = stringArray(body.allowedDirectories)
      ?? [...autonomy.allowedDirectories, ...(destination ? [destination] : [])];
    const orchestrator = orchestratorFor(workspace);
    const execution = await orchestrator.create({
      workspaceId: workspace.id,
      ...(typeof body.name === "string" ? { name: body.name } : {}),
      prompt,
      mode,
      ...(readModel(body.model) ? { model: readModel(body.model)! } : {}),
      ...(destination ? { destination } : {}),
      ...(stringArray(body.operations) ? { operations: stringArray(body.operations)! } : { operations: autonomy.operations }),
      allowedDirectories,
      ...(stringArray(body.artifactTypes) ? { artifactTypes: stringArray(body.artifactTypes)! } : { artifactTypes: autonomy.artifactTypes }),
      ...(body.onUnauthorized === "ask" || body.onUnauthorized === "block" || body.onUnauthorized === "fail-task"
        ? { onUnauthorized: body.onUnauthorized }
        : { onUnauthorized: mode === "fully" ? "block" : "ask" }),
      allowQuestions: body.allowQuestions === true ? true : mode === "fully" ? false : autonomy.allowQuestions,
      ...(stringArray(body.allowedCommands) ? { allowedCommands: stringArray(body.allowedCommands)! } : { allowedCommands: autonomy.allowedCommands }),
      packs: autonomy.packs,
      ...(numberOrUndefined(body.maxAttempts) !== undefined ? { maxAttempts: numberOrUndefined(body.maxAttempts) } : { maxAttempts: autonomy.maxAttempts }),
      ...(numberOrUndefined(body.maxConcurrency) !== undefined ? { maxConcurrency: numberOrUndefined(body.maxConcurrency) } : { maxConcurrency: autonomy.maxConcurrency }),
    });
    orchestrator.startInBackground(execution.id);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "autonomy.execution.start",
      target: autonomyStoragePath(workspace.path),
      summary: `Started autonomy execution ${execution.id} (${execution.mode})`,
      timestamp: Date.now(),
    });
    return options.jsonResponse({ execution, journal: [] }, 202);
  });

  addRoute(routes, "GET", "/workspace/:id/autonomy/executions/:executionId", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const orchestrator = orchestratorFor(workspace);
    const execution = await orchestrator.get(ctx.params.executionId);
    if (!execution) throw new ApiError(404, "autonomy_execution_not_found", "Autonomous execution not found");
    return options.jsonResponse({ execution, journal: await orchestrator.journal(execution.id, 200) });
  });

  addRoute(routes, "GET", "/workspace/:id/autonomy/executions/:executionId/journal", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const orchestrator = orchestratorFor(workspace);
    const execution = await orchestrator.get(ctx.params.executionId);
    if (!execution) throw new ApiError(404, "autonomy_execution_not_found", "Autonomous execution not found");
    return options.jsonResponse({ journal: await orchestrator.journal(execution.id, 1000) });
  });

  addRoute(routes, "POST", "/workspace/:id/autonomy/sessions/:sessionId/permissions/:requestId/decide", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const sessionId = ctx.params.sessionId?.trim();
    if (!sessionId) throw new ApiError(400, "autonomy_session_required", "Session id is required");
    const body = await options.readJsonBody(ctx.request);
    const policy = await readAutonomySessionPolicy(workspace.path, sessionId);
    if (!policy || policy.mode === "supervised") {
      return options.jsonResponse({ decision: "ask", reason: "no autonomous policy for this session" });
    }
    const type = typeof body.type === "string" ? body.type.trim() : "";
    if (!type) throw new ApiError(400, "autonomy_permission_type_required", "Permission type is required");
    const patterns = Array.isArray(body.patterns)
      ? body.patterns.flatMap((entry) => (typeof entry === "string" && entry.trim() ? [entry.trim()] : []))
      : typeof body.pattern === "string" && body.pattern.trim()
        ? [body.pattern.trim()]
        : [];
    const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
      ? body.metadata as Record<string, unknown>
      : {};
    const decision = evaluateAutonomyPermission(policy, {
      type,
      pattern: patterns,
      metadata,
    }, workspace.path);
    return options.jsonResponse({
      decision: decision.action,
      reason: decision.reason,
      operation: decision.operation,
      paths: decision.paths,
      requestId: ctx.params.requestId,
      // For the model to go on without it, and for the conversation to explain it.
      ...(decision.action === "deny" ? { feedback: autonomyDenialFeedback(decision) } : {}),
    });
  });

  addRoute(routes, "POST", "/workspace/:id/autonomy/sessions/:sessionId/questions/:requestId/answer", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const sessionId = ctx.params.sessionId?.trim();
    if (!sessionId) throw new ApiError(400, "autonomy_session_required", "Session id is required");
    const body = await options.readJsonBody(ctx.request);
    const policy = await readAutonomySessionPolicy(workspace.path, sessionId);
    if (!policy || policy.mode === "supervised" || !policy.allowQuestions) {
      return options.jsonResponse({
        answers: null,
        reason: "questions are not auto-answered for this session",
        requestId: ctx.params.requestId,
      });
    }
    const answers = autoQuestionAnswers(body.questions);
    if (answers.length === 0 || answers.some((answer) => answer.length === 0)) {
      return options.jsonResponse({
        answers: null,
        reason: "question has no selectable option",
        requestId: ctx.params.requestId,
      });
    }
    return options.jsonResponse({
      answers,
      reason: "first recommended option",
      requestId: ctx.params.requestId,
    });
  });

  addRoute(routes, "POST", "/workspace/:id/autonomy/cleanup", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const autonomy = await readAutonomyConfig(workspace.path);
    const removed = await orchestratorFor(workspace).cleanup(autonomy.retentionDays);
    return options.jsonResponse({ removed });
  });

  addRoute(routes, "POST", "/workspace/:id/autonomy/executions/:executionId/cancel", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const orchestrator = orchestratorFor(workspace);
    const existing = await orchestrator.get(ctx.params.executionId);
    if (!existing) throw new ApiError(404, "autonomy_execution_not_found", "Autonomous execution not found");
    const execution = await orchestrator.cancel(existing.id);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "autonomy.execution.cancel",
      target: autonomyStoragePath(workspace.path),
      summary: `Cancelled autonomy execution ${execution.id}`,
      timestamp: Date.now(),
    });
    return options.jsonResponse({ execution });
  });

  addRoute(routes, "POST", "/workspace/:id/autonomy/executions/:executionId/resume", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const orchestrator = orchestratorFor(workspace);
    const existing = await orchestrator.get(ctx.params.executionId);
    if (!existing) throw new ApiError(404, "autonomy_execution_not_found", "Autonomous execution not found");
    orchestrator.resumeInBackground(existing.id);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "autonomy.execution.resume",
      target: autonomyStoragePath(workspace.path),
      summary: `Resumed autonomy execution ${existing.id}`,
      timestamp: Date.now(),
    });
    return options.jsonResponse({ execution: await orchestrator.get(existing.id) });
  });
}
