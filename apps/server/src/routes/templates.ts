import { recordAudit } from "../audit.js";
import { ApiError } from "../errors.js";
import {
  deleteTemplate,
  duplicateTemplate,
  exportTemplateArchive,
  importTemplateArchive,
  listTemplates,
  readTemplate,
  readTemplateCatalog,
  renderTemplatePackage,
  templatesRootForScope,
  updateTemplateMetadata,
  type TemplateInventoryScope,
  type TemplatePackage,
} from "../templates.js";
import type { TemplateScope } from "@openwork/document-templates";
import type { ApprovalRequest, ServerConfig, TokenScope, WorkspaceInfo } from "../types.js";
import { shortId } from "../utils.js";
import { addRoute, type RequestContext, type Route } from "./registry.js";

type JsonResponse = (data: unknown, status?: number) => Response;
type ReadJsonBody = (request: Request) => Promise<Record<string, unknown>>;

type ReloadTrigger = {
  type: "template";
  name?: string;
  action?: "added" | "removed" | "updated";
  path?: string;
};

interface RegisterTemplateRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  jsonResponse: JsonResponse;
  readJsonBody: ReadJsonBody;
  ensureWritable: (config: ServerConfig) => void;
  requireApproval: (ctx: RequestContext, input: Omit<ApprovalRequest, "id" | "createdAt" | "actor">) => Promise<void>;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
  resolveWorkspace: (config: ServerConfig, id: string) => Promise<WorkspaceInfo>;
  recordReload: (ctx: RequestContext, workspace: WorkspaceInfo, reason: "templates", trigger?: ReloadTrigger) => void;
}

function readScope(value: unknown, fallback: TemplateInventoryScope): TemplateInventoryScope {
  if (value === "workspace" || value === "global" || value === "all") return value;
  return fallback;
}

function contentDisposition(filename: string): string {
  const asciiName = filename.replace(/[^\x20-\x7E]/g, "_");
  const encodedName = encodeURIComponent(filename);
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`;
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

function assertGlobalScopeAllowed(workspace: WorkspaceInfo): void {
  if (workspace.workspaceType !== "local") {
    throw new ApiError(
      400,
      "templates_global_requires_local",
      "Global templates are available only for local workspaces",
    );
  }
}

function resolveRequestScope(
  ctx: RequestContext,
  workspace: WorkspaceInfo,
  requested: TemplateScope,
  options: { requireClientScope: RegisterTemplateRoutesOptions["requireClientScope"] },
): TemplateScope;
function resolveRequestScope(
  ctx: RequestContext,
  workspace: WorkspaceInfo,
  requested: TemplateInventoryScope,
  options: { requireClientScope: RegisterTemplateRoutesOptions["requireClientScope"] },
): TemplateInventoryScope;
function resolveRequestScope(
  ctx: RequestContext,
  workspace: WorkspaceInfo,
  requested: TemplateInventoryScope,
  options: { requireClientScope: RegisterTemplateRoutesOptions["requireClientScope"] },
): TemplateInventoryScope {
  if (requested === "workspace") return requested;
  assertGlobalScopeAllowed(workspace);
  if (ctx.actor?.scope === "owner") return requested;
  if (requested === "global") {
    options.requireClientScope(ctx, "owner");
  }
  // Collaborators can still list local templates through `all`, but never see
  // the host-wide inventory.
  return "workspace";
}

function resolveDetailScope(
  ctx: RequestContext,
  workspace: WorkspaceInfo,
  requested: TemplateInventoryScope,
  options: { requireClientScope: RegisterTemplateRoutesOptions["requireClientScope"] },
): TemplateInventoryScope {
  if (requested !== "all") return resolveRequestScope(ctx, workspace, requested, options);
  return resolveRequestScope(ctx, workspace, "all", options);
}

async function readTemplateForRequest(
  workspace: WorkspaceInfo,
  scope: TemplateInventoryScope,
  slug: string,
): Promise<TemplatePackage> {
  if (scope !== "all") return await readTemplate(workspace.path, scope, slug);
  try {
    return await readTemplate(workspace.path, "workspace", slug);
  } catch (error) {
    if (!isNotFound(error)) throw error;
    return await readTemplate(workspace.path, "global", slug);
  }
}

function stringField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

function stringArrayField(body: Record<string, unknown>, key: string): string[] | undefined {
  const value = body[key];
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((entry) => (typeof entry === "string" ? [entry] : []));
}

export function registerTemplateRoutes(options: RegisterTemplateRoutesOptions): void {
  const { routes, config } = options;

  addRoute(routes, "GET", "/workspace/:id/templates", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const requested = readScope(ctx.url.searchParams.get("scope"), "workspace");
    const scope = resolveRequestScope(ctx, workspace, requested, options);
    const items = await listTemplates(workspace.path, scope);
    return options.jsonResponse({ items, scope });
  });

  // Fixed routes must be registered before `/templates/:slug`.
  addRoute(routes, "GET", "/workspace/:id/templates/catalog", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const requested = readScope(ctx.url.searchParams.get("scope"), "workspace");
    const scope = resolveRequestScope(ctx, workspace, requested, options);
    const items = await readTemplateCatalog(workspace.path, scope);
    return options.jsonResponse({ items, scope });
  });

  addRoute(routes, "POST", "/workspace/:id/templates/import", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const contentType = ctx.request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      throw new ApiError(400, "invalid_multipart", "Expected multipart/form-data");
    }
    let form: FormData;
    try {
      form = await ctx.request.formData();
    } catch {
      throw new ApiError(400, "invalid_multipart", "Malformed multipart/form-data");
    }
    const requested = readScope(form.get("scope"), "workspace");
    if (requested === "all") {
      throw new ApiError(400, "invalid_template_scope", "Choose workspace or global to import a template");
    }
    const scope = resolveRequestScope(ctx, workspace, requested, options);
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError(400, "missing_template_archive", "Import requires a file field");
    }
    await options.requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "templates.import",
      summary: `Import document template ${file.name}`,
      paths: [templatesRootForScope(scope, workspace.path)],
    });
    const imported = await importTemplateArchive({
      workspaceRoot: workspace.path,
      scope,
      file,
    });
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "templates.import",
      target: imported.item.path,
      summary: `Imported template ${imported.item.slug}`,
      timestamp: Date.now(),
    });
    options.recordReload(ctx, workspace, "templates", {
      type: "template",
      name: imported.item.slug,
      action: "added",
      path: imported.item.path,
    });
    return options.jsonResponse(imported, 201);
  });

  addRoute(routes, "GET", "/workspace/:id/templates/:slug/export", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const requested = readScope(ctx.url.searchParams.get("scope"), "workspace");
    if (requested === "all") {
      throw new ApiError(400, "invalid_template_scope", "Choose workspace or global to export a template");
    }
    const scope = resolveRequestScope(ctx, workspace, requested, options);
    const archive = await exportTemplateArchive({
      workspaceRoot: workspace.path,
      scope,
      slug: ctx.params.slug,
    });
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "templates.export",
      target: archive.fileName,
      summary: `Exported template ${ctx.params.slug}`,
      timestamp: Date.now(),
    });
    const headers = new Headers();
    headers.set("Content-Type", "application/zip");
    headers.set("Content-Disposition", contentDisposition(archive.fileName));
    headers.set("Content-Length", String(archive.data.byteLength));
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Cache-Control", "no-store");
    const body = archive.data.buffer.slice(
      archive.data.byteOffset,
      archive.data.byteOffset + archive.data.byteLength,
    ) as ArrayBuffer;
    return new Response(body, { status: 200, headers });
  });

  addRoute(routes, "GET", "/workspace/:id/templates/:slug", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const requested = readScope(ctx.url.searchParams.get("scope"), "workspace");
    const scope = resolveDetailScope(ctx, workspace, requested, options);
    const result = await readTemplateForRequest(workspace, scope, ctx.params.slug);
    return options.jsonResponse(result);
  });

  addRoute(routes, "PATCH", "/workspace/:id/templates/:slug", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const requested = readScope(body.scope ?? ctx.url.searchParams.get("scope"), "workspace");
    if (requested === "all") {
      throw new ApiError(400, "invalid_template_scope", "Choose workspace or global to update a template");
    }
    const scope = resolveRequestScope(ctx, workspace, requested, options);
    const existing = await readTemplate(workspace.path, scope, ctx.params.slug);
    await options.requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "templates.update",
      summary: `Update template ${existing.item.slug}`,
      paths: [existing.item.path],
    });
    const updated = await updateTemplateMetadata(workspace.path, scope, ctx.params.slug, {
      name: stringField(body, "name"),
      description: stringField(body, "description"),
      tags: stringArrayField(body, "tags"),
    });
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "templates.update",
      target: updated.item.path,
      summary: `Updated template ${updated.item.slug}`,
      timestamp: Date.now(),
    });
    options.recordReload(ctx, workspace, "templates", {
      type: "template",
      name: updated.item.slug,
      action: "updated",
      path: updated.item.path,
    });
    return options.jsonResponse(updated);
  });

  addRoute(routes, "DELETE", "/workspace/:id/templates/:slug", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const requested = readScope(ctx.url.searchParams.get("scope"), "workspace");
    if (requested === "all") {
      throw new ApiError(400, "invalid_template_scope", "Choose workspace or global to delete a template");
    }
    const scope = resolveRequestScope(ctx, workspace, requested, options);
    const existing = await readTemplate(workspace.path, scope, ctx.params.slug);
    await options.requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "templates.delete",
      summary: `Delete template ${existing.item.slug}`,
      paths: [existing.item.path],
    });
    const deleted = await deleteTemplate(workspace.path, scope, ctx.params.slug);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "templates.delete",
      target: deleted.path,
      summary: `Deleted template ${deleted.slug}`,
      timestamp: Date.now(),
    });
    options.recordReload(ctx, workspace, "templates", {
      type: "template",
      name: deleted.slug,
      action: "removed",
      path: deleted.path,
    });
    return options.jsonResponse({ ok: true, ...deleted });
  });

  addRoute(routes, "POST", "/workspace/:id/templates/:slug/duplicate", "client", async (ctx) => {
    options.ensureWritable(config);
    options.requireClientScope(ctx, "collaborator");
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const requestedSource = readScope(body.scope ?? ctx.url.searchParams.get("scope"), "workspace");
    const requestedTarget = readScope(body.targetScope, requestedSource);
    if (requestedSource === "all" || requestedTarget === "all") {
      throw new ApiError(400, "invalid_template_scope", "Choose workspace or global to duplicate a template");
    }
    const sourceScope = resolveRequestScope(ctx, workspace, requestedSource, options);
    const targetScope = resolveRequestScope(ctx, workspace, requestedTarget, options);
    const duplicated = await duplicateTemplate({
      workspaceRoot: workspace.path,
      sourceScope,
      slug: ctx.params.slug,
      targetScope,
      targetSlug: stringField(body, "targetSlug"),
      name: stringField(body, "name"),
    });
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "templates.duplicate",
      target: duplicated.item.path,
      summary: `Duplicated template ${ctx.params.slug} to ${duplicated.item.slug}`,
      timestamp: Date.now(),
    });
    options.recordReload(ctx, workspace, "templates", {
      type: "template",
      name: duplicated.item.slug,
      action: "added",
      path: duplicated.item.path,
    });
    return options.jsonResponse(duplicated, 201);
  });

  addRoute(routes, "POST", "/workspace/:id/templates/:slug/render", "client", async (ctx) => {
    const workspace = await options.resolveWorkspace(config, ctx.params.id);
    const body = await options.readJsonBody(ctx.request);
    const requested = readScope(body.scope ?? ctx.url.searchParams.get("scope"), "workspace");
    if (requested === "all") {
      throw new ApiError(400, "invalid_template_scope", "Choose workspace or global to render a template");
    }
    const scope = resolveRequestScope(ctx, workspace, requested, options);
    const result = await renderTemplatePackage({
      workspaceRoot: workspace.path,
      scope,
      slug: ctx.params.slug,
      data: body.data,
      variant: typeof body.variant === "string" ? body.variant : undefined,
      highlightSlots: body.highlightSlots === true,
    });
    return options.jsonResponse(result);
  });
}
