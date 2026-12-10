import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

import {
  generateSampleData,
  isTemplateSlug,
  mimeTypeForTemplatePath,
  normalizeTemplateRelativePath,
  parseTemplateManifest,
  slugifyTemplateName,
  type TemplateFile,
  type TemplateKind,
  type TemplateManifest,
  type TemplateScope,
  type TemplateValidationIssue,
} from "@openwork/document-templates";

import { ApiError } from "./errors.js";
import { looksLikePdf, withPdfDocument } from "./pdf-attachments/pdfium.js";
import {
  globalTemplateBackupsDir,
  globalTemplateDraftsDir,
  projectTemplateBackupsDir,
  projectTemplateDraftsDir,
} from "./workspace-files.js";
import {
  readTemplate,
  readTemplateDirectory,
  renderTemplateAt,
  templatesRootForScope,
  walkTemplateFiles,
  type TemplatePackage,
} from "./templates.js";

export type TemplateDraftModel = {
  providerID: string;
  modelID: string;
  variant?: string | null;
};

export type TemplateDraftMetadata = {
  id: string;
  scope: TemplateScope;
  kind: TemplateKind;
  title: string;
  createdAt: number;
  updatedAt: number;
  sessionId: string | null;
  model: TemplateDraftModel | null;
  base: { slug: string; revision: string } | null;
  status: "editing" | "applying" | "failed";
};

export type TemplateDraft = TemplatePackage & {
  draft: TemplateDraftMetadata;
  snapshots: number;
};

export type TemplateDraftFileChange = {
  path: string;
  text?: string;
  delete?: boolean;
};

export type TemplateDraftUpload = {
  path: string;
  name: string;
  size: number;
  mime: string;
};

export type TemplateDraftExampleBrief = {
  path: string;
  name: string;
  mime: string;
  kind: "text" | "pdf" | "office" | "image" | "binary";
  text: string;
  note?: string;
};

const DRAFT_METADATA_FILE = ".draft.json";
const DRAFT_SNAPSHOT_DIR = ".snapshots";
const DRAFT_SUPPORT_DIR = "examples/support";
const DRAFT_MAX_SUPPORT_FILES = 8;
const DRAFT_MAX_EXAMPLE_BYTES = 50 * 1024 * 1024;
const DRAFT_MAX_ASSET_BYTES = 10 * 1024 * 1024;
const DRAFT_MAX_TEXT_BYTES = 2_000_000;
const DRAFT_MAX_SNAPSHOTS = 10;
const DRAFT_ID_PATTERN = /^tpl_[a-z0-9-]{8,80}$/;
const EXAMPLE_EXTENSIONS = new Set(["pdf", "docx", "pptx", "html", "htm", "md", "markdown", "txt", "png", "jpg", "jpeg", "webp", "svg"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object"
    && error !== null
    && "code" in error
    && (error as { code?: unknown }).code === "ENOENT";
}

function draftNotFound(id: string): ApiError {
  return new ApiError(404, "template_draft_not_found", `Template draft not found: ${id}`);
}

function invalidDraft(message: string, details?: unknown): ApiError {
  return new ApiError(400, "invalid_template_draft", message, details);
}

function draftNotReady(details?: unknown): ApiError {
  return new ApiError(
    409,
    "template_draft_not_ready",
    "O modelo ainda não está pronto para pré-visualização. Continue editando ou aguarde a IA terminar e tente atualizar novamente.",
    details,
  );
}

export function templatesDraftRoot(scope: TemplateScope, workspaceRoot: string): string {
  return scope === "global" ? globalTemplateDraftsDir() : projectTemplateDraftsDir(workspaceRoot);
}

function templatesBackupRoot(scope: TemplateScope, workspaceRoot: string): string {
  return scope === "global" ? globalTemplateBackupsDir() : projectTemplateBackupsDir(workspaceRoot);
}

function assertDraftId(id: string): string {
  const trimmed = id.trim();
  if (!DRAFT_ID_PATTERN.test(trimmed)) {
    throw new ApiError(400, "invalid_template_draft_id", "Template draft id is invalid");
  }
  return trimmed;
}

function draftDirectory(scope: TemplateScope, workspaceRoot: string, id: string): string {
  return join(templatesDraftRoot(scope, workspaceRoot), assertDraftId(id));
}

function metadataPath(directory: string): string {
  return join(directory, DRAFT_METADATA_FILE);
}

async function readMetadata(directory: string): Promise<TemplateDraftMetadata> {
  try {
    const raw = JSON.parse(await readFile(metadataPath(directory), "utf8")) as unknown;
    if (!isRecord(raw)) throw new Error("Metadata is not an object");
    const id = typeof raw.id === "string" ? raw.id : "";
    const scope = raw.scope === "global" ? "global" : raw.scope === "workspace" ? "workspace" : null;
    if (!id || !scope) throw new Error("Metadata is missing id or scope");
    const model = isRecord(raw.model) && typeof raw.model.providerID === "string" && typeof raw.model.modelID === "string"
      ? {
          providerID: raw.model.providerID,
          modelID: raw.model.modelID,
          variant: typeof raw.model.variant === "string" ? raw.model.variant : null,
        }
      : null;
    const base = isRecord(raw.base) && typeof raw.base.slug === "string" && typeof raw.base.revision === "string"
      ? { slug: raw.base.slug, revision: raw.base.revision }
      : null;
    return {
      id,
      scope,
      kind: raw.kind === "presentation" ? "presentation" : "document",
      title: typeof raw.title === "string" ? raw.title : "Modelo",
      createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
      sessionId: typeof raw.sessionId === "string" ? raw.sessionId : null,
      model,
      base,
      status: raw.status === "applying" ? "applying" : raw.status === "failed" ? "failed" : "editing",
    };
  } catch (error) {
    if (isNotFound(error)) throw draftNotFound(basename(directory));
    throw invalidDraft(error instanceof Error ? error.message : "Template draft metadata is invalid");
  }
}

async function writeMetadata(directory: string, metadata: TemplateDraftMetadata): Promise<void> {
  const path = metadataPath(directory);
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  await rm(path, { force: true });
  await rename(temporary, path);
}

async function countSnapshots(directory: string): Promise<number> {
  try {
    return (await readdir(join(directory, DRAFT_SNAPSHOT_DIR), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).length;
  } catch {
    return 0;
  }
}

export async function readTemplateDraft(
  scope: TemplateScope,
  workspaceRoot: string,
  id: string,
): Promise<TemplateDraft> {
  const directory = draftDirectory(scope, workspaceRoot, id);
  const draft = await readMetadata(directory);
  const parsed = await readTemplateDirectory(directory, scope, draft.id);
  return { ...parsed, draft, snapshots: await countSnapshots(directory) };
}

export async function updateTemplateDraftMetadata(
  scope: TemplateScope,
  workspaceRoot: string,
  id: string,
  update: {
    title?: string;
    sessionId?: string | null;
    model?: TemplateDraftModel | null;
    status?: TemplateDraftMetadata["status"];
  },
): Promise<TemplateDraftMetadata> {
  const directory = draftDirectory(scope, workspaceRoot, id);
  const current = await readMetadata(directory);
  const next: TemplateDraftMetadata = {
    ...current,
    ...(update.title !== undefined ? { title: update.title.trim() || current.title } : {}),
    ...(update.sessionId !== undefined ? { sessionId: update.sessionId } : {}),
    ...(update.model !== undefined ? { model: update.model } : {}),
    ...(update.status !== undefined ? { status: update.status } : {}),
    updatedAt: Date.now(),
  };
  await writeMetadata(directory, next);
  return next;
}

function defaultManifest(input: {
  slug: string;
  name: string;
  description: string;
  kind: TemplateKind;
}): TemplateManifest {
  return {
    schemaVersion: 1,
    slug: input.slug,
    name: input.name,
    description: input.description,
    kind: input.kind,
    language: "pt-BR",
    tags: [],
    ...(input.kind === "presentation"
      ? { slide: { width: 1280, height: 720 } }
      : { page: { size: "A4", orientation: "portrait", margin: "18mm" } }),
    render: {
      layout: "layout.html",
      styles: ["styles/template.css"],
      assets: [],
      sampleData: "examples/sample.json",
      sampleVariants: {},
      maxPages: 30,
    },
    slots: {
      title: { type: "text", label: "Título", required: true, maxLength: 160 },
      subtitle: { type: "text", label: "Subtítulo" },
      summary: { type: "markdown", label: "Resumo" },
      sections: {
        type: "list",
        label: "Seções",
        item: {
          type: "object",
          fields: {
            heading: { type: "text", required: true, maxLength: 120 },
            body: { type: "markdown" },
          },
        },
      },
      footer: { type: "text", label: "Rodapé" },
    },
    instructions: "instructions.md",
    generation: {
      whenToUse: `Use para gerar ${input.name.toLowerCase()}.`,
      output: input.kind === "presentation" ? "pdf" : "pdf",
      fileName: `${input.slug}-{date}.pdf`,
    },
  };
}

const SCAFFOLD_LAYOUT = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="styles/template.css">
</head>
<body>
  <main class="ow-document">
    <section class="ow-page ow-cover">
      <p class="ow-eyebrow">Documento</p>
      <h1>{{title}}</h1>
      <p class="ow-subtitle">{{subtitle}}</p>
    </section>

    <section class="ow-page">
      <h2>Resumo</h2>
      {{{summary}}}
    </section>

    {{#each sections}}
    <section class="ow-page">
      <h2>{{heading}}</h2>
      {{{body}}}
    </section>
    {{/each}}

    <footer class="ow-footer">{{footer}}</footer>
  </main>
</body>
</html>
`;

const SCAFFOLD_CSS = `:root {
  --ow-ink: #1f2937;
  --ow-muted: #6b7280;
  --ow-accent: #1d4ed8;
  --ow-rule: #d1d5db;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  color: var(--ow-ink);
  font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
  font-size: 11pt;
  line-height: 1.55;
}

.ow-page {
  width: 210mm;
  min-height: 297mm;
  padding: 18mm;
  margin: 0 auto 12mm;
  background: #fff;
  break-after: page;
}

.ow-cover {
  display: flex;
  flex-direction: column;
  justify-content: center;
  border-top: 8px solid var(--ow-accent);
}

.ow-eyebrow {
  color: var(--ow-accent);
  font-size: 9pt;
  font-weight: 700;
  letter-spacing: 0.18em;
  text-transform: uppercase;
}

h1 {
  margin: 0 0 8mm;
  font-size: 30pt;
  line-height: 1.1;
  letter-spacing: -0.03em;
}

h2 {
  margin: 0 0 5mm;
  padding-bottom: 2mm;
  border-bottom: 1px solid var(--ow-rule);
  font-size: 17pt;
}

.ow-subtitle { color: var(--ow-muted); font-size: 14pt; }

.ow-footer {
  margin-top: 10mm;
  color: var(--ow-muted);
  font-size: 8pt;
}

table { width: 100%; border-collapse: collapse; }
th, td { padding: 2mm; border-bottom: 1px solid var(--ow-rule); text-align: left; }
`;

const SCAFFOLD_INSTRUCTIONS = `# Modelo

Use este modelo para gerar um documento consistente.

## Estrutura

1. Capa com título e subtítulo.
2. Resumo.
3. Seções.
4. Rodapé.

## Tom

Direto, claro e profissional.

## Saída

Gere um PDF com o nome indicado em \`generation.fileName\`.
`;

async function writeScaffold(
  directory: string,
  input: { slug: string; name: string; description: string; kind: TemplateKind },
): Promise<void> {
  await mkdir(join(directory, "styles"), { recursive: true });
  await mkdir(join(directory, "examples"), { recursive: true });
  await mkdir(join(directory, "assets"), { recursive: true });
  const manifest = defaultManifest(input);
  await writeFile(join(directory, "template.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  await writeFile(join(directory, "layout.html"), SCAFFOLD_LAYOUT, "utf8");
  await writeFile(join(directory, "styles", "template.css"), SCAFFOLD_CSS, "utf8");
  await writeFile(join(directory, "instructions.md"), SCAFFOLD_INSTRUCTIONS, "utf8");
  await writeFile(
    join(directory, "examples", "sample.json"),
    `${JSON.stringify(generateSampleData(manifest), null, 2)}\n`,
    "utf8",
  );
}

async function copyPackageFiles(source: string, target: string): Promise<void> {
  for (const file of await walkTemplateFiles(source)) {
    const targetPath = join(target, file.path);
    await mkdir(dirname(targetPath), { recursive: true });
    await copyFile(file.absolutePath, targetPath);
  }
}

function isReferenceFilePath(path: string): boolean {
  return path.startsWith(`${DRAFT_SUPPORT_DIR}/`) || /^examples\/source\.[^/]+$/.test(path);
}

/**
 * Support files are authoring aids: they help the AI design the template but
 * must not travel into published templates or new edit drafts.
 */
async function removeReferenceFiles(directory: string): Promise<void> {
  for (const file of await walkTemplateFiles(directory)) {
    if (isReferenceFilePath(file.path)) await rm(file.absolutePath, { force: true });
  }
}

export async function createTemplateDraft(input: {
  workspaceRoot: string;
  scope: TemplateScope;
  kind?: TemplateKind;
  name?: string;
  description?: string;
  baseSlug?: string;
}): Promise<TemplateDraft> {
  const draftId = `tpl_${randomUUID()}`;
  const directory = draftDirectory(input.scope, input.workspaceRoot, draftId);
  await mkdir(directory, { recursive: true });

  let base: TemplateDraftMetadata["base"] = null;
  let kind = input.kind ?? "document";
  let title = input.name?.trim() || "Novo modelo";
  let description = input.description?.trim() || "Modelo de documento criado no Rocket.";

  if (input.baseSlug?.trim()) {
    const source = await readTemplate(input.workspaceRoot, input.scope, input.baseSlug.trim());
    if (!source.manifest) {
      await rm(directory, { recursive: true, force: true });
      throw invalidDraft("Only a valid template can be used as a draft base", { issues: source.issues });
    }
    await copyPackageFiles(source.item.path, directory);
    await removeReferenceFiles(directory);
    base = { slug: source.item.slug, revision: source.item.revision };
    kind = source.manifest.kind;
    title = input.name?.trim() || source.manifest.name;
    description = input.description?.trim() || source.manifest.description;
    if (input.name?.trim()) {
      const raw = JSON.parse(await readFile(join(directory, "template.json"), "utf8")) as Record<string, unknown>;
      await writeFile(
        join(directory, "template.json"),
        `${JSON.stringify({ ...raw, name: title }, null, 2)}\n`,
        "utf8",
      );
    }
  } else {
    const slug = slugifyTemplateName(title, "novo-modelo");
    await writeScaffold(directory, { slug, name: title, description, kind });
  }

  const now = Date.now();
  const metadata: TemplateDraftMetadata = {
    id: draftId,
    scope: input.scope,
    kind,
    title,
    createdAt: now,
    updatedAt: now,
    sessionId: null,
    model: null,
    base,
    status: "editing",
  };
  await writeMetadata(directory, metadata);
  return await readTemplateDraft(input.scope, input.workspaceRoot, draftId);
}

export async function writeTemplateDraftFiles(input: {
  workspaceRoot: string;
  scope: TemplateScope;
  id: string;
  changes: TemplateDraftFileChange[];
}): Promise<TemplateDraft> {
  const directory = draftDirectory(input.scope, input.workspaceRoot, input.id);
  const metadata = await readMetadata(directory);
  for (const change of input.changes) {
    let path: string;
    try {
      path = normalizeTemplateRelativePath(change.path);
    } catch (error) {
      throw invalidDraft(error instanceof Error ? error.message : String(error), { path: change.path });
    }
    const absolutePath = join(directory, path);
    if (change.delete) {
      await rm(absolutePath, { force: true, recursive: false });
      continue;
    }
    if (typeof change.text !== "string") {
      throw invalidDraft(`File change requires text: ${path}`);
    }
    if (new TextEncoder().encode(change.text).byteLength > DRAFT_MAX_TEXT_BYTES) {
      throw new ApiError(413, "template_draft_file_too_large", `Template draft file is too large: ${path}`);
    }
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, change.text, "utf8");
  }
  await writeMetadata(directory, { ...metadata, updatedAt: Date.now() });
  return await readTemplateDraft(input.scope, input.workspaceRoot, input.id);
}

function exampleExtension(filename: string): string {
  return extname(filename).replace(/^\./, "").toLowerCase();
}

export async function uploadTemplateDraftFile(input: {
  workspaceRoot: string;
  scope: TemplateScope;
  id: string;
  kind: "example" | "asset";
  file: File;
  name?: string;
}): Promise<TemplateDraftUpload> {
  const directory = draftDirectory(input.scope, input.workspaceRoot, input.id);
  const metadata = await readMetadata(directory);
  const originalName = input.name?.trim() || input.file.name || "arquivo";
  const extension = exampleExtension(originalName);
  const bytes = new Uint8Array(await input.file.arrayBuffer());
  const maxBytes = input.kind === "example" ? DRAFT_MAX_EXAMPLE_BYTES : DRAFT_MAX_ASSET_BYTES;
  if (bytes.byteLength > maxBytes) {
    throw new ApiError(413, "template_draft_upload_too_large", `Upload exceeds ${maxBytes} bytes`);
  }

  let relativePath: string;
  if (input.kind === "example") {
    if (!EXAMPLE_EXTENSIONS.has(extension)) {
      throw new ApiError(400, "template_draft_example_type", `Unsupported example type: ${extension || "unknown"}`);
    }
    const supportDir = join(directory, DRAFT_SUPPORT_DIR);
    await mkdir(supportDir, { recursive: true });
    const safeName = basename(originalName)
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^[.-]+/, "")
      .replace(/-+$/, "");
    const fileName = safeName && extname(safeName) ? safeName : `arquivo-${Date.now()}.${extension || "bin"}`;
    const existing = (await readdir(supportDir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && !entry.isSymbolicLink());
    if (!existing.some((entry) => entry.name === fileName) && existing.length >= DRAFT_MAX_SUPPORT_FILES) {
      throw new ApiError(
        413,
        "template_draft_support_limit",
        `At most ${DRAFT_MAX_SUPPORT_FILES} support files are allowed`,
      );
    }
    relativePath = `${DRAFT_SUPPORT_DIR}/${fileName}`;
  } else {
    const safeName = basename(originalName).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!safeName) throw new ApiError(400, "template_draft_asset_name", "Asset name is invalid");
    relativePath = `assets/${safeName}`;
    await mkdir(join(directory, "assets"), { recursive: true });
  }

  await writeFile(join(directory, relativePath), bytes);
  await writeMetadata(directory, { ...metadata, updatedAt: Date.now() });
  return {
    path: relativePath,
    name: originalName,
    size: bytes.byteLength,
    mime: input.file.type || mimeTypeForTemplatePath(relativePath),
  };
}

function stripXmlText(xml: string): string {
  return xml
    .replace(/<w:tab\b[^>]*\/>/gi, " ")
    .replace(/<w:br\b[^>]*\/>/gi, "\n")
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<\/a:p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function officeText(bytes: Uint8Array, extension: string): Promise<string> {
  // `@openwork/workbook` exports TypeScript source for Bun/Vite. The embedded
  // Electron server runs under Node, so load it lazily and fall back to a
  // reference-only note instead of breaking server startup.
  const workbook = await import("@openwork/workbook").catch(() => null);
  if (!workbook) throw new Error("Office text extraction is unavailable in this runtime");
  const entries = workbook.listZipEntries(bytes);
  const wanted = extension === "docx"
    ? entries.filter((entry) => entry.name === "word/document.xml")
    : entries.filter((entry) => /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name))
      .sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }));
  const chunks: string[] = [];
  for (const entry of wanted.slice(0, 12)) {
    chunks.push(stripXmlText(workbook.utf8Text(await workbook.readZipEntryData(bytes, entry))));
  }
  return chunks.filter(Boolean).join("\n\n");
}

async function exampleBriefFromFile(
  directory: string,
  path: string,
): Promise<TemplateDraftExampleBrief> {
  const name = basename(path);
  const extension = exampleExtension(name);
  const bytes = new Uint8Array(await readFile(join(directory, path)));
  const mime = mimeTypeForTemplatePath(path);
  const truncated = (text: string) => text.length > 20_000 ? `${text.slice(0, 20_000)}\n\n[truncated]` : text;

  if (["md", "markdown", "txt", "html", "htm", "json"].includes(extension)) {
    return { path, name, mime, kind: "text", text: truncated(new TextDecoder().decode(bytes)) };
  }
  if (extension === "pdf" && looksLikePdf(bytes)) {
    try {
      const text = await withPdfDocument(bytes, async (document) => {
        const pages = Math.min(document.info.pageCount, 8);
        const chunks: string[] = [];
        for (let page = 1; page <= pages; page += 1) {
          chunks.push(`--- page ${page} ---\n${document.pageText(page)}`);
        }
        return chunks.join("\n\n");
      });
      return { path, name, mime, kind: "pdf", text: truncated(text) };
    } catch {
      return { path, name, mime, kind: "pdf", text: "", note: "PDF could not be read; use it only as a visual reference." };
    }
  }
  if (extension === "docx" || extension === "pptx") {
    try {
      return { path, name, mime, kind: "office", text: truncated(await officeText(bytes, extension)) };
    } catch {
      return { path, name, mime, kind: "office", text: "", note: "Office file could not be read; use it only as a visual reference." };
    }
  }
  if (["png", "jpg", "jpeg", "webp", "svg"].includes(extension)) {
    return { path, name, mime, kind: "image", text: "", note: "Image reference attached to the draft." };
  }
  return { path, name, mime, kind: "binary", text: "", note: "Binary reference attached to the draft." };
}

export async function readTemplateDraftExampleBriefs(
  scope: TemplateScope,
  workspaceRoot: string,
  id: string,
): Promise<TemplateDraftExampleBrief[]> {
  const directory = draftDirectory(scope, workspaceRoot, id);
  await readMetadata(directory);
  const paths: string[] = [];
  try {
    for (const entry of await readdir(join(directory, "examples"), { withFileTypes: true })) {
      if (entry.isFile() && !entry.isSymbolicLink() && entry.name.startsWith("source.")) {
        paths.push(`examples/${entry.name}`);
      }
    }
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  try {
    for (const entry of await readdir(join(directory, DRAFT_SUPPORT_DIR), { withFileTypes: true })) {
      if (entry.isFile() && !entry.isSymbolicLink()) {
        paths.push(`${DRAFT_SUPPORT_DIR}/${entry.name}`);
      }
    }
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  const briefs: TemplateDraftExampleBrief[] = [];
  for (const path of paths.sort().slice(0, DRAFT_MAX_SUPPORT_FILES)) {
    try {
      briefs.push(await exampleBriefFromFile(directory, path));
    } catch {
      // Ignore support files that disappear or cannot be read.
    }
  }
  return briefs;
}

export async function validateTemplateDraft(
  scope: TemplateScope,
  workspaceRoot: string,
  id: string,
): Promise<{ issues: TemplateValidationIssue[]; revision: string; files: TemplateFile[] }> {
  const draft = await readTemplateDraft(scope, workspaceRoot, id);
  return { issues: draft.issues, revision: draft.item.revision, files: draft.files };
}

export async function previewTemplateDraft(input: {
  scope: TemplateScope;
  workspaceRoot: string;
  id: string;
  data?: unknown;
  variant?: string;
  highlightSlots?: boolean;
}): Promise<{ html: string; pages: number; warnings: TemplateValidationIssue[]; revision: string }> {
  const draft = await readTemplateDraft(input.scope, input.workspaceRoot, input.id);
  if (!draft.manifest) {
    throw draftNotReady({ issues: draft.issues });
  }
  const result = await renderTemplateAt(draft.item.path, draft.manifest, {
    data: input.data,
    variant: input.variant,
    highlightSlots: input.highlightSlots,
  });
  return { ...result, revision: draft.item.revision };
}

async function snapshotPackage(directory: string, snapshot: string): Promise<void> {
  await mkdir(snapshot, { recursive: true });
  await copyPackageFiles(directory, snapshot);
}

export async function snapshotTemplateDraft(
  scope: TemplateScope,
  workspaceRoot: string,
  id: string,
): Promise<void> {
  const directory = draftDirectory(scope, workspaceRoot, id);
  const metadata = await readMetadata(directory);
  const snapshotsDir = join(directory, DRAFT_SNAPSHOT_DIR);
  const snapshot = join(snapshotsDir, `${Date.now()}-${randomUUID().slice(0, 8)}`);
  await snapshotPackage(directory, snapshot);
  const entries = (await readdir(snapshotsDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort();
  for (const stale of entries.slice(0, Math.max(0, entries.length - DRAFT_MAX_SNAPSHOTS))) {
    await rm(join(snapshotsDir, stale), { recursive: true, force: true });
  }
  await writeMetadata(directory, { ...metadata, updatedAt: Date.now() });
}

async function latestSnapshot(directory: string): Promise<string | null> {
  try {
    const entries = (await readdir(join(directory, DRAFT_SNAPSHOT_DIR), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .map((entry) => entry.name)
      .sort();
    const latest = entries.at(-1);
    return latest ? join(directory, DRAFT_SNAPSHOT_DIR, latest) : null;
  } catch {
    return null;
  }
}

async function removePackageFiles(directory: string): Promise<void> {
  for (const file of await walkTemplateFiles(directory)) {
    await rm(file.absolutePath, { force: true });
  }
}

export async function undoTemplateDraft(
  scope: TemplateScope,
  workspaceRoot: string,
  id: string,
): Promise<TemplateDraft> {
  const directory = draftDirectory(scope, workspaceRoot, id);
  await readMetadata(directory);
  const snapshot = await latestSnapshot(directory);
  if (!snapshot) throw new ApiError(409, "template_draft_no_snapshot", "There is no snapshot to undo");
  await removePackageFiles(directory);
  await copyPackageFiles(snapshot, directory);
  await rm(snapshot, { recursive: true, force: true });
  return await readTemplateDraft(scope, workspaceRoot, id);
}

export async function deleteTemplateDraft(
  scope: TemplateScope,
  workspaceRoot: string,
  id: string,
): Promise<{ id: string; path: string }> {
  const directory = draftDirectory(scope, workspaceRoot, id);
  await readMetadata(directory);
  await rm(directory, { recursive: true, force: true });
  return { id, path: directory };
}

async function availableSlug(root: string, requested: string): Promise<string> {
  let slug = requested;
  let counter = 2;
  while (true) {
    try {
      await stat(join(root, slug));
    } catch (error) {
      if (isNotFound(error)) return slug;
      throw error;
    }
    slug = `${requested}-${counter}`;
    counter += 1;
    if (counter > 100) throw new ApiError(409, "template_slug_limit", "Could not find an available template slug");
  }
}

export async function applyTemplateDraft(input: {
  workspaceRoot: string;
  scope: TemplateScope;
  id: string;
  name?: string;
  description?: string;
  tags?: string[];
}): Promise<TemplatePackage> {
  const draft = await readTemplateDraft(input.scope, input.workspaceRoot, input.id);
  if (!draft.manifest || draft.issues.some((entry) => entry.severity === "error")) {
    throw invalidDraft("Template draft is invalid and cannot be saved", { issues: draft.issues });
  }
  const manifest = draft.manifest;
  const targetScope = draft.draft.scope;
  const targetRoot = templatesRootForScope(targetScope, input.workspaceRoot);
  const targetSlug = draft.draft.base?.slug ?? await availableSlug(targetRoot, manifest.slug);
  if (!isTemplateSlug(targetSlug)) {
    throw invalidDraft("Template slug is invalid");
  }

  if (draft.draft.base) {
    const live = await readTemplate(input.workspaceRoot, targetScope, targetSlug).catch(() => null);
    if (!live || live.item.revision !== draft.draft.base.revision) {
      throw new ApiError(409, "template_draft_conflict", "The published template changed since this draft started", {
        expectedRevision: draft.draft.base.revision,
        currentRevision: live?.item.revision ?? null,
      });
    }
  }

  const targetDirectory = join(targetRoot, targetSlug);
  const backupRoot = templatesBackupRoot(targetScope, input.workspaceRoot);
  let backupPath: string | null = null;
  try {
    await stat(targetDirectory);
    backupPath = join(backupRoot, `${targetSlug}-${Date.now()}`);
    await mkdir(backupRoot, { recursive: true });
    await copyPackageFiles(targetDirectory, backupPath);
    await rm(targetDirectory, { recursive: true, force: true });
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  try {
    await mkdir(targetDirectory, { recursive: true });
    await copyPackageFiles(draft.item.path, targetDirectory);
    await removeReferenceFiles(targetDirectory);
    const raw = JSON.parse(await readFile(join(targetDirectory, "template.json"), "utf8")) as Record<string, unknown>;
    const next = {
      ...raw,
      ...(input.name?.trim() ? { name: input.name.trim() } : {}),
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      ...(input.tags ? { tags: input.tags } : {}),
      slug: targetSlug,
    };
    const parsed = parseTemplateManifest(next);
    if (!parsed.manifest) {
      throw invalidDraft("Template metadata is invalid after apply", { issues: parsed.issues });
    }
    await writeFile(join(targetDirectory, "template.json"), `${JSON.stringify(parsed.manifest, null, 2)}\n`, "utf8");
    await deleteTemplateDraft(input.scope, input.workspaceRoot, input.id);
    return await readTemplate(input.workspaceRoot, targetScope, targetSlug);
  } catch (error) {
    // Restore the previous published package when the apply failed after the
    // target was removed.
    if (backupPath) {
      await rm(targetDirectory, { recursive: true, force: true });
      await copyPackageFiles(backupPath, targetDirectory);
    } else {
      await rm(targetDirectory, { recursive: true, force: true });
    }
    throw error;
  }
}
