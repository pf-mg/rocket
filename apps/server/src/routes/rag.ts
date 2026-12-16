import { resolve } from "node:path";
import { shortId } from "../utils.js";
import { recordAudit } from "../audit.js";
import { ApiError } from "../errors.js";
import type { ServerConfig, TokenScope, WorkspaceInfo } from "../types.js";
import type { WorkspaceRagService } from "../workspace-rag/service.js";
import { addRoute, type RequestContext, type Route } from "./registry.js";

type JsonResponse = (data: unknown, status?: number) => Response;
type ReadJsonBody = (request: Request) => Promise<Record<string, unknown>>;

export interface RegisterRagRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  jsonResponse: JsonResponse;
  readJsonBody: ReadJsonBody;
  ensureWritable: (config: ServerConfig) => void;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
  resolveWorkspace: (config: ServerConfig, id: string) => Promise<WorkspaceInfo>;
  service: WorkspaceRagService;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertLocalWorkspace(workspace: WorkspaceInfo): void {
  if (workspace.workspaceType === "remote") {
    throw new ApiError(400, "rag_remote_workspace_unsupported", "RAG é executado no servidor que possui o workspace");
  }
}

function resolveWorkspaceRef(config: ServerConfig, input: { workspaceId?: string; directory?: string }): WorkspaceInfo | null {
  if (input.workspaceId) {
    const found = config.workspaces.find((entry) => entry.id === input.workspaceId);
    if (found) return found;
  }
  if (input.directory) {
    const wanted = resolve(input.directory);
    return config.workspaces.find((entry) => {
      const candidates = [entry.path, entry.directory].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
      return candidates.some((candidate) => resolve(candidate) === wanted);
    }) ?? null;
  }
  return null;
}

export function registerRagRoutes(options: RegisterRagRoutesOptions): void {
  const { routes, config, service } = options;

  addRoute(routes, "GET", "/workspace/:id/rag/config", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const ragConfig = await service.getConfig(workspace);
    const status = await service.status(workspace);
    return options.jsonResponse({ config: ragConfig, status });
  });

  addRoute(routes, "PATCH", "/workspace/:id/rag/config", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    assertLocalWorkspace(workspace);
    const body = await options.readJsonBody(ctx.request);
    const current = await service.getConfig(workspace);
    const patch = isRecord(body.config) ? body.config : body;
    const merged = {
      ...current,
      ...patch,
      provider: isRecord(patch.provider)
        ? (patch.provider.kind && patch.provider.kind !== current.provider.kind
          ? patch.provider
          : { ...current.provider, ...patch.provider })
        : current.provider,
      retrieval: isRecord(patch.retrieval) ? { ...current.retrieval, ...patch.retrieval } : current.retrieval,
      chunking: isRecord(patch.chunking) ? { ...current.chunking, ...patch.chunking } : current.chunking,
    };
    const explicitSecret = typeof body.apiKey === "string"
      ? { apiKey: body.apiKey }
      : typeof patch.apiKey === "string"
        ? { apiKey: patch.apiKey }
        : undefined;
    const updated = await service.updateConfig(workspace, merged, explicitSecret);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "rag.config.write",
      target: ".rocket/rag/config.json",
      summary: updated.enabled ? "Atualizou a configuração do RAG" : "Desabilitou o RAG do workspace",
      timestamp: Date.now(),
    }).catch(() => undefined);
    return options.jsonResponse({ config: updated, status: await service.status(workspace) });
  });

  addRoute(routes, "GET", "/workspace/:id/rag/status", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    return options.jsonResponse({ status: await service.status(workspace) });
  });

  addRoute(routes, "POST", "/workspace/:id/rag/reindex", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    assertLocalWorkspace(workspace);
    return options.jsonResponse({ status: await service.reindex(workspace) });
  });

  addRoute(routes, "POST", "/workspace/:id/rag/pause", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    assertLocalWorkspace(workspace);
    return options.jsonResponse({ status: await service.pause(workspace) });
  });

  addRoute(routes, "POST", "/workspace/:id/rag/resume", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    assertLocalWorkspace(workspace);
    return options.jsonResponse({ status: await service.resume(workspace) });
  });

  addRoute(routes, "GET", "/workspace/:id/rag/sources", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const sessionId = (ctx.url.searchParams.get("sessionId") ?? "").trim();
    if (!sessionId) {
      throw new ApiError(400, "rag_session_required", "sessionId é obrigatório");
    }
    const messageId = (ctx.url.searchParams.get("messageId") ?? "").trim() || null;
    return options.jsonResponse({ items: service.listSources(workspace.id, sessionId, messageId) });
  });

  addRoute(routes, "POST", "/rag/query", "client", async (ctx) => {
    const body = await options.readJsonBody(ctx.request);
    const workspace = resolveWorkspaceRef(config, {
      workspaceId: typeof body.workspaceId === "string" ? body.workspaceId.trim() : undefined,
      directory: typeof body.directory === "string" ? body.directory.trim() : undefined,
    });
    if (!workspace) {
      throw new ApiError(404, "workspace_not_found", "Workspace não encontrado para a consulta RAG");
    }
    const query = typeof body.query === "string" ? body.query : "";
    const topK = typeof body.topK === "number" && Number.isFinite(body.topK)
      ? Math.max(1, Math.min(50, Math.round(body.topK)))
      : undefined;
    const path = typeof body.path === "string" && body.path.trim() ? body.path.trim() : undefined;
    const result = await service.query(workspace, query, {
      ...(typeof body.sessionId === "string" && body.sessionId.trim() ? { sessionId: body.sessionId.trim() } : {}),
      ...(typeof body.messageId === "string" && body.messageId.trim() ? { messageId: body.messageId.trim() } : {}),
      ...(topK !== undefined ? { topK } : {}),
      ...(path ? { path } : {}),
    });
    return options.jsonResponse(result);
  });
}
