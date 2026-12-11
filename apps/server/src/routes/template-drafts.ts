import type { TemplateScope } from "@openwork/document-templates";

import { recordAudit } from "../audit.js";
import { ApiError } from "../errors.js";
import {
  applyTemplateDraft,
  createTemplateDraft,
  deleteTemplateDraft,
  previewTemplateDraft,
  readTemplateDraft,
  undoTemplateDraft,
  uploadTemplateDraftFile,
  validateTemplateDraft,
  writeTemplateDraftFiles,
  type TemplateDraftFileChange,
} from "../template-drafts.js";
import { runTemplateStudioTurn, type TemplateStudioEngine } from "../template-studio-chat.js";
import type { ApprovalRequest, ServerConfig, TokenScope, WorkspaceInfo } from "../types.js";
import { shortId } from "../utils.js";
import { addRoute, type RequestContext, type Route } from "./registry.js";

type JsonResponse = (data: unknown, status?: number) => Response;
type ReadJsonBody = (request: Request) => Promise<Record<string, unknown>>;

interface RegisterTemplateDraftRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  jsonResponse: JsonResponse;
  readJsonBody: ReadJsonBody;
  ensureWritable: (config: ServerConfig) => void;
  requireApproval: (ctx: RequestContext, input: Omit<ApprovalRequest, "id" | "createdAt" | "actor">) => Promise<void>;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
  resolveWorkspace: (config: ServerConfig, id: string) => Promise<WorkspaceInfo>;
  createEngine: (workspace: WorkspaceInfo) => TemplateStudioEngine;
  recordReload: (
    ctx: RequestContext,
    workspace: WorkspaceInfo,
    reason: "templates",
    trigger?: { type: "template"; name?: string; action?: "added" | "removed" | "updated"; path?: string },
  ) => void;
}

function readScope(value: unknown, fallback: TemplateScope): TemplateScope {
  return value === "global" ? "global" : fallback;
}

function resolveScope(
  ctx: RequestContext,
  workspace: WorkspaceInfo,
  requested: TemplateScope,
  options: RegisterTemplateDraftRoutesOptions,
): TemplateScope {
  if (requested === "workspace") return "workspace";
  if (workspace.workspaceType !== "local") {
    throw new ApiError(400, "templates_global_requires_local", "Global templates are available only for local workspaces");
  }
  if (ctx.actor?.scope !== "owner") options.requireClientScope(ctx, "owner");
  return "global";
}

function changesField(body: Record<string, unknown>): TemplateDraftFileChange[] {
  const value = body.changes;
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    if (typeof record.path !== "string") return [];
    return [{
      path: record.path,
      ...(typeof record.text === "string" ? { text: record.text } : {}),
      ...(record.delete === true ? { delete: true } : {}),
    }];
  });
}

export function registerTemplateDraftRoutes(options: RegisterTemplateDraftRoutesOptions): void {
  const { routes, config } = options;

  addRoute(routes, "POST", "/workspace/:id/templates/drafts", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const scope = resolveScope(ctx, workspace, readScope(body.scope, "workspace"), options);
    const draft = await createTemplateDraft({
      workspaceRoot: workspace.path,
      scope,
      kind: body.kind === "presentation" ? "presentation" : "document",
      name: typeof body.name === "string" ? body.name : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      baseSlug: typeof body.baseSlug === "string" ? body.baseSlug : undefined,
    });
    return options.jsonResponse(draft, 201);
  });

  addRoute(routes, "GET", "/workspace/:id/templates/drafts/:draftId", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const scope = resolveScope(ctx, workspace, readScope(ctx.url.searchParams.get("scope"), "workspace"), options);
    return options.jsonResponse(await readTemplateDraft(scope, workspace.path, ctx.params.draftId));
  });

  addRoute(routes, "PATCH", "/workspace/:id/templates/drafts/:draftId/files", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const scope = resolveScope(ctx, workspace, readScope(body.scope, "workspace"), options);
    const draft = await writeTemplateDraftFiles({
      workspaceRoot: workspace.path,
      scope,
      id: ctx.params.draftId,
      changes: changesField(body),
    });
    return options.jsonResponse(draft);
  });

  addRoute(routes, "POST", "/workspace/:id/templates/drafts/:draftId/upload", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    let form: FormData;
    try {
      form = await ctx.request.formData();
    } catch {
      throw new ApiError(400, "invalid_multipart", "Malformed multipart/form-data");
    }
    const scope = resolveScope(ctx, workspace, readScope(form.get("scope"), "workspace"), options);
    const kind = form.get("kind") === "asset" ? "asset" : "example";
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError(400, "missing_template_draft_file", "Upload requires a file field");
    }
    const uploaded = await uploadTemplateDraftFile({
      workspaceRoot: workspace.path,
      scope,
      id: ctx.params.draftId,
      kind,
      file,
      name: typeof form.get("name") === "string" ? String(form.get("name")) : undefined,
    });
    return options.jsonResponse(uploaded);
  });

  addRoute(routes, "POST", "/workspace/:id/templates/drafts/:draftId/validate", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const scope = resolveScope(ctx, workspace, readScope(body.scope, "workspace"), options);
    return options.jsonResponse(await validateTemplateDraft(scope, workspace.path, ctx.params.draftId));
  });

  addRoute(routes, "POST", "/workspace/:id/templates/drafts/:draftId/preview", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const scope = resolveScope(ctx, workspace, readScope(body.scope, "workspace"), options);
    return options.jsonResponse(await previewTemplateDraft({
      scope,
      workspaceRoot: workspace.path,
      id: ctx.params.draftId,
      data: body.data,
      variant: typeof body.variant === "string" ? body.variant : undefined,
      highlightSlots: body.highlightSlots === true,
    }));
  });

  addRoute(routes, "POST", "/workspace/:id/templates/drafts/:draftId/undo", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const scope = resolveScope(ctx, workspace, readScope(body.scope, "workspace"), options);
    return options.jsonResponse(await undoTemplateDraft(scope, workspace.path, ctx.params.draftId));
  });

  addRoute(routes, "DELETE", "/workspace/:id/templates/drafts/:draftId", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const scope = resolveScope(ctx, workspace, readScope(ctx.url.searchParams.get("scope"), "workspace"), options);
    return options.jsonResponse(await deleteTemplateDraft(scope, workspace.path, ctx.params.draftId));
  });

  addRoute(routes, "POST", "/workspace/:id/templates/drafts/:draftId/apply", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const scope = resolveScope(ctx, workspace, readScope(body.scope, "workspace"), options);
    const draft = await readTemplateDraft(scope, workspace.path, ctx.params.draftId);
    await options.requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "templates.apply",
      summary: `Apply template draft ${draft.item.slug}`,
      paths: [draft.item.path],
    });
    const applied = await applyTemplateDraft({
      workspaceRoot: workspace.path,
      scope,
      id: ctx.params.draftId,
      name: typeof body.name === "string" ? body.name : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      tags: Array.isArray(body.tags) ? body.tags.flatMap((tag) => (typeof tag === "string" ? [tag] : [])) : undefined,
    });
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "templates.apply",
      target: applied.item.path,
      summary: `Applied template ${applied.item.slug}`,
      timestamp: Date.now(),
    });
    options.recordReload(ctx, workspace, "templates", {
      type: "template",
      name: applied.item.slug,
      action: "updated",
      path: applied.item.path,
    });
    return options.jsonResponse(applied);
  });

  addRoute(routes, "POST", "/workspace/:id/templates/drafts/:draftId/chat", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const scope = resolveScope(ctx, workspace, readScope(body.scope, "workspace"), options);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) throw new ApiError(400, "missing_template_studio_message", "Message is required");
    const model = typeof body.model === "object" && body.model !== null && !Array.isArray(body.model)
      ? (() => {
          const record = body.model as Record<string, unknown>;
          return typeof record.providerID === "string" && typeof record.modelID === "string"
            ? { providerID: record.providerID, modelID: record.modelID, variant: typeof record.variant === "string" ? record.variant : null }
            : null;
        })()
      : null;
    if (!model) {
      throw new ApiError(400, "template_studio_model_required", "Choose an AI model before editing the template");
    }

    const engine = options.createEngine(workspace);
    const abortController = new AbortController();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            // The client may have already closed the stream.
          }
        };
        const emit = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            closed = true;
          }
        };
        const onAbort = () => abortController.abort();
        const heartbeat = setInterval(() => emit("heartbeat", { at: Date.now() }), 15_000);
        heartbeat.unref?.();
        ctx.request.signal.addEventListener("abort", onAbort, { once: true });
        if (ctx.request.signal.aborted) abortController.abort();
        void runTemplateStudioTurn({
          workspaceRoot: workspace.path,
          scope,
          draftId: ctx.params.draftId,
          message,
          model,
          highlightSlots: body.highlightSlots === true,
          engine,
          emit,
          signal: abortController.signal,
        })
          .catch((error) => {
            emit("turn.error", {
              message: error instanceof Error ? error.message : "Template Studio turn failed",
              retryable: true,
            });
          })
          .finally(() => {
            clearInterval(heartbeat);
            ctx.request.signal.removeEventListener("abort", onAbort);
            close();
          });
      },
      cancel() {
        abortController.abort();
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  });
}
