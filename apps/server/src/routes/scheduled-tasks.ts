import type {
  ScheduledTaskBatchInput,
  ScheduledTaskBatchSource,
  ScheduledTaskInput,
  ScheduledTaskMode,
  ScheduledTaskModel,
  ScheduledTaskPack,
  ScheduledTaskPolicy,
  ScheduledTaskResolution,
  ScheduledTaskUpdate,
} from "@openwork/types/scheduled-tasks";

import { recordAudit } from "../audit.js";
import { ApiError } from "../errors.js";
import { TASK_PACKS } from "../scheduled-tasks/policy.js";
import type { ScheduledTaskScheduler } from "../scheduled-tasks/scheduler.js";
import type { ServerConfig, TokenScope, WorkspaceInfo } from "../types.js";
import { shortId } from "../utils.js";
import { addRoute, type RequestContext, type Route } from "./registry.js";

export interface RegisterScheduledTaskRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  scheduler: ScheduledTaskScheduler;
  jsonResponse: (data: unknown, status?: number) => Response;
  readJsonBody: (request: Request) => Promise<Record<string, unknown>>;
  ensureWritable: (config: ServerConfig) => void;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
  resolveWorkspace: (config: ServerConfig, id: string) => Promise<WorkspaceInfo>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(field: string): ApiError {
  return new ApiError(400, "scheduled_task_invalid_payload", `${field} is not valid`, { field });
}

function optionalString(body: Record<string, unknown>, field: string, max: number): string | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > max) throw invalid(field);
  return value;
}

function optionalBoolean(body: Record<string, unknown>, field: string): boolean | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw invalid(field);
  return value;
}

function readModel(value: unknown, field: string): ScheduledTaskModel {
  if (!isRecord(value)) throw invalid(field);
  const providerID = typeof value.providerID === "string" ? value.providerID.trim() : "";
  const modelID = typeof value.modelID === "string" ? value.modelID.trim() : "";
  if (!providerID || !modelID) throw invalid(field);
  return {
    providerID,
    modelID,
    ...(typeof value.variant === "string" && value.variant.trim() ? { variant: value.variant.trim() } : {}),
  };
}

function readMode(value: unknown): ScheduledTaskMode {
  // `supervised` needs someone at the screen, so it is never accepted here.
  if (value === "semi" || value === "fully") return value;
  throw invalid("mode");
}

function readPolicy(value: unknown): ScheduledTaskPolicy {
  if (!isRecord(value)) throw invalid("policy");
  const list = (field: string): string[] => {
    const entries = value[field];
    if (!Array.isArray(entries) || !entries.every((entry) => typeof entry === "string")) throw invalid(`policy.${field}`);
    return entries;
  };
  return {
    operations: list("operations"),
    allowedDirectories: list("allowedDirectories"),
    artifactTypes: list("artifactTypes"),
    allowedCommands: list("allowedCommands"),
    allowQuestions: value.allowQuestions === true,
  };
}

function readPacks(value: unknown): ScheduledTaskPack[] {
  if (!Array.isArray(value) || !value.every((entry) => TASK_PACKS.includes(entry))) throw invalid("packs");
  return TASK_PACKS.filter((pack) => value.includes(pack));
}

function readBatchSource(value: unknown): ScheduledTaskBatchSource {
  if (!isRecord(value)) throw invalid("batch.source");
  const strings = (entries: unknown, field: string): string[] => {
    if (!Array.isArray(entries) || !entries.every((entry) => typeof entry === "string" && entry.length <= 4_096)) throw invalid(field);
    return entries as string[];
  };
  if (value.kind === "files") return { kind: "files", paths: strings(value.paths, "batch.source.paths") };
  if (value.kind !== "folder" || typeof value.path !== "string") throw invalid("batch.source");
  return {
    kind: "folder",
    path: value.path,
    extensions: strings(value.extensions ?? [], "batch.source.extensions"),
    recursive: value.recursive === true,
  };
}

function readBatch(value: unknown): ScheduledTaskBatchInput {
  if (!isRecord(value)) throw invalid("batch");
  const { output } = value;
  if (output !== undefined && output !== "answer" && output !== "files" && output !== "both") throw invalid("batch.output");
  return {
    source: readBatchSource(value.source),
    ...(output ? { output } : {}),
    // Changing or moving the originals is never assumed.
    editOriginals: value.editOriginals === true,
    moveProcessed: value.moveProcessed === true,
    onlyChanged: value.onlyChanged !== false,
    allowWeb: value.allowWeb === true,
    ...(value.allowConnectors === undefined ? {} : { allowConnectors: value.allowConnectors === true }),
  };
}

function readUpdate(body: Record<string, unknown>): ScheduledTaskUpdate {
  const update: ScheduledTaskUpdate = {};
  const name = optionalString(body, "name", 200);
  if (name !== undefined) update.name = name;
  const prompt = optionalString(body, "prompt", 100_000);
  if (prompt !== undefined) update.prompt = prompt;
  if (body.batch !== undefined) update.batch = body.batch === null ? null : readBatch(body.batch);
  if (body.schedule !== undefined) update.schedule = body.schedule as ScheduledTaskUpdate["schedule"];
  if (body.model !== undefined) update.model = readModel(body.model, "model");
  if (body.fallbackModel !== undefined) {
    update.fallbackModel = body.fallbackModel === null ? null : readModel(body.fallbackModel, "fallbackModel");
  }
  if (body.mode !== undefined) update.mode = readMode(body.mode);
  if (body.policy !== undefined) update.policy = readPolicy(body.policy);
  if (body.packs !== undefined) update.packs = readPacks(body.packs);
  if (body.notifications !== undefined) {
    if (body.notifications !== "all" && body.notifications !== "failures") throw invalid("notifications");
    update.notifications = body.notifications;
  }
  for (const field of [
    "includeLastResult",
    "runLateWithoutAsking",
    "usesBrowser",
    "startNow",
    "testFirst",
    "confirmExternalModel",
    "confirmExternalFallback",
    "confirmScripts",
  ] as const) {
    const value = optionalBoolean(body, field);
    if (value !== undefined) update[field] = value;
  }
  return update;
}

function readResolution(body: Record<string, unknown>): ScheduledTaskResolution {
  if (body.action === "run" || body.action === "skip") return { action: body.action };
  if (body.action === "postpone" && typeof body.until === "number") return { action: "postpone", until: body.until };
  throw invalid("action");
}

export function registerScheduledTaskRoutes(options: RegisterScheduledTaskRoutesOptions): void {
  const { routes, config, scheduler, jsonResponse } = options;
  const base = "/workspace/:id/scheduled-tasks";

  const audit = (ctx: RequestContext, workspace: WorkspaceInfo, action: string, taskId: string, summary: string) =>
    recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: `scheduled_task.${action}`,
      target: taskId,
      summary,
      timestamp: Date.now(),
    });

  /** Every change needs a writable server and at least the collaborator scope. */
  const writable = async (ctx: RequestContext): Promise<WorkspaceInfo> => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    return await options.resolveWorkspace(config, ctx.params.id);
  };

  addRoute(routes, "GET", "/scheduled-tasks", "client", async () => jsonResponse(await scheduler.list()));

  addRoute(routes, "PUT", "/scheduled-tasks/settings", "client", async (ctx) => {
    options.ensureWritable(config);
    // The external cloud policy belongs to the owner of the computer.
    options.requireClientScope(ctx, "owner");
    const settings = await scheduler.updateSettings(await options.readJsonBody(ctx.request));
    return jsonResponse({ settings });
  });

  addRoute(routes, "GET", base, "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    return jsonResponse(await scheduler.list(workspace.id));
  });

  addRoute(routes, "POST", `${base}/preview`, "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    return jsonResponse(await scheduler.preview(workspace, {
      schedule: body.schedule,
      startNow: body.startNow === true,
      batch: body.batch ? readBatch(body.batch) : null,
      model: body.model ? readModel(body.model, "model") : null,
      fallbackModel: body.fallbackModel ? readModel(body.fallbackModel, "fallbackModel") : null,
      mode: body.mode === undefined ? "fully" : readMode(body.mode),
    }));
  });

  addRoute(routes, "POST", base, "client", async (ctx) => {
    const workspace = await writable(ctx);
    const body = await options.readJsonBody(ctx.request);
    const sessionId = optionalString(body, "sessionId", 256)?.trim();
    if (!sessionId) throw invalid("sessionId");
    const input = readUpdate(body);
    if (!input.prompt?.trim()) throw new ApiError(400, "scheduled_task_prompt_required", "The task prompt is required");
    if (!input.schedule) throw invalid("schedule");
    if (!input.model) throw invalid("model");
    const task = await scheduler.create(workspace, { ...input, sessionId } as ScheduledTaskInput);
    await audit(ctx, workspace, "create", task.id, `Created scheduled task ${task.id} (${task.schedule.kind}, ${task.mode})`);
    return jsonResponse({ task }, 201);
  });

  addRoute(routes, "GET", `${base}/:taskId`, "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    return jsonResponse(await scheduler.detail(workspace.id, ctx.params.taskId));
  });

  addRoute(routes, "PATCH", `${base}/:taskId`, "client", async (ctx) => {
    const workspace = await writable(ctx);
    const task = await scheduler.update(workspace, ctx.params.taskId, readUpdate(await options.readJsonBody(ctx.request)));
    await audit(ctx, workspace, "update", task.id, `Updated scheduled task ${task.id}`);
    return jsonResponse({ task });
  });

  addRoute(routes, "POST", `${base}/:taskId/policy`, "client", async (ctx) => {
    const workspace = await writable(ctx);
    const body = await options.readJsonBody(ctx.request);
    const task = await scheduler.updatePolicy(workspace, ctx.params.taskId, readPolicy(body.policy));
    await audit(ctx, workspace, "update_policy", task.id, `Updated the permissions of scheduled task ${task.id}`);
    return jsonResponse({ task });
  });

  addRoute(routes, "POST", `${base}/:taskId/packs`, "client", async (ctx) => {
    const workspace = await writable(ctx);
    const body = await options.readJsonBody(ctx.request);
    if (body.action !== "allow" && body.action !== "keep") throw invalid("action");
    const packs = readPacks(body.packs);
    if (packs.length === 0) throw invalid("packs");
    const runId = optionalString(body, "runId", 200)?.trim();
    const task = await scheduler.decidePacks(workspace, ctx.params.taskId, {
      action: body.action, packs, ...(runId ? { runId } : {}), confirmScripts: body.confirmScripts === true,
    });
    await audit(ctx, workspace, `packs_${body.action}`, task.id, `Scheduled task ${task.id}: ${body.action} ${packs.join(", ")}`);
    return jsonResponse({ task });
  });

  addRoute(routes, "DELETE", `${base}/:taskId`, "client", async (ctx) => {
    const workspace = await writable(ctx);
    await scheduler.remove(workspace.id, ctx.params.taskId);
    await audit(ctx, workspace, "delete", ctx.params.taskId, `Deleted scheduled task ${ctx.params.taskId}`);
    return jsonResponse({ ok: true });
  });

  const actions = {
    pause: (workspace: WorkspaceInfo, taskId: string) => scheduler.pause(workspace.id, taskId),
    resume: (workspace: WorkspaceInfo, taskId: string) => scheduler.resume(workspace.id, taskId),
    run: (workspace: WorkspaceInfo, taskId: string) => scheduler.runNow(workspace.id, taskId),
    cancel: (workspace: WorkspaceInfo, taskId: string) => scheduler.cancel(workspace.id, taskId),
  };
  for (const [action, apply] of Object.entries(actions)) {
    addRoute(routes, "POST", `${base}/:taskId/${action}`, "client", async (ctx) => {
      const workspace = await writable(ctx);
      const task = await apply(workspace, ctx.params.taskId);
      await audit(ctx, workspace, action, task.id, `Scheduled task ${task.id}: ${action}`);
      return jsonResponse({ task });
    });
  }

  const batch = `${base}/:taskId/batches/:runId`;

  addRoute(routes, "GET", `${batch}/items`, "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const since = Number(ctx.url.searchParams.get("since") ?? 0);
    return jsonResponse(await scheduler.batchItems(workspace.id, ctx.params.taskId, ctx.params.runId, Number.isFinite(since) ? since : 0));
  });

  const batchActions = {
    pause: (workspace: WorkspaceInfo, taskId: string, runId: string) => scheduler.pauseBatch(workspace.id, taskId, runId),
    continue: (workspace: WorkspaceInfo, taskId: string, runId: string) => scheduler.continueBatch(workspace.id, taskId, runId),
    "retry-failed": (workspace: WorkspaceInfo, taskId: string, runId: string) =>
      scheduler.retryBatchFailures(workspace.id, taskId, runId),
  };
  for (const [action, apply] of Object.entries(batchActions)) {
    addRoute(routes, "POST", `${batch}/${action}`, "client", async (ctx) => {
      const workspace = await writable(ctx);
      const task = await apply(workspace, ctx.params.taskId, ctx.params.runId);
      await audit(ctx, workspace, `batch_${action.replace("-", "_")}`, task.id, `Batch of task ${task.id}: ${action}`);
      return jsonResponse({ task });
    });
  }

  addRoute(routes, "POST", `${batch}/return`, "client", async (ctx) => {
    const workspace = await writable(ctx);
    const { taskId, runId } = ctx.params;
    const result = await scheduler.returnBatchFiles(workspace.id, taskId, runId);
    await audit(ctx, workspace, "batch_return", taskId, `Batch of task ${taskId}: ${result.returned} files returned`);
    return jsonResponse(result);
  });

  addRoute(routes, "POST", `${base}/:taskId/resolve`, "client", async (ctx) => {
    const workspace = await writable(ctx);
    const resolution = readResolution(await options.readJsonBody(ctx.request));
    const task = await scheduler.resolvePending(workspace.id, ctx.params.taskId, resolution);
    await audit(ctx, workspace, "resolve", task.id, `Scheduled task ${task.id}: missed time resolved with ${resolution.action}`);
    return jsonResponse({ task });
  });

  addRoute(routes, "POST", `${base}/:taskId/seen`, "client", async (ctx) => {
    const workspace = await writable(ctx);
    const body = await options.readJsonBody(ctx.request);
    const task = await scheduler.see(workspace.id, ctx.params.taskId, optionalString(body, "runId", 200)?.trim() || null);
    return jsonResponse({ task });
  });
}
