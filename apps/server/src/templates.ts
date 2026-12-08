import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import {
  generateSampleData,
  isTemplateSlug,
  isTextTemplateMime,
  mimeTypeForTemplatePath,
  normalizeTemplateRelativePath,
  parseTemplateManifest,
  renderTemplate,
  type TemplateAsset,
  type TemplateCatalogItem,
  type TemplateFile,
  type TemplateInventoryItem,
  type TemplateManifest,
  type TemplateRenderResult,
  type TemplateScope,
  type TemplateValidationIssue,
  validateTemplateFiles,
} from "@openwork/document-templates";

import { ApiError } from "./errors.js";
import { globalTemplatesDir, projectTemplatesDir } from "./workspace-files.js";

export type TemplateInventoryScope = TemplateScope | "all";

export type TemplatePackage = {
  item: TemplateInventoryItem;
  manifest: TemplateManifest | null;
  files: TemplateFile[];
  issues: TemplateValidationIssue[];
};

export type TemplateDuplicateResult = TemplatePackage;

const TEMPLATE_MAX_PACKAGE_BYTES = 10_000_000;
const TEMPLATE_MAX_TEXT_FILE_BYTES = 2_000_000;
const TEMPLATE_MAX_FILES = 64;
const IGNORED_DIRECTORIES = new Set([".git", ".snapshots", "node_modules", "preview"]);

export type TemplateFileEntry = {
  path: string;
  absolutePath: string;
  size: number;
  mtimeMs: number;
};

function isNotFound(error: unknown): boolean {
  return typeof error === "object"
    && error !== null
    && "code" in error
    && (error as { code?: unknown }).code === "ENOENT";
}

function invalidTemplateError(message: string, details?: unknown): ApiError {
  return new ApiError(400, "invalid_template", message, details);
}

function templateNotFoundError(slug: string): ApiError {
  return new ApiError(404, "template_not_found", `Template not found: ${slug}`);
}

function assertTemplateSlug(slug: string): string {
  const trimmed = slug.trim();
  if (!isTemplateSlug(trimmed)) {
    throw new ApiError(400, "invalid_template_slug", "Template slug must be lowercase kebab-case");
  }
  return trimmed;
}

function safeRelativePath(path: string): string {
  try {
    return normalizeTemplateRelativePath(path);
  } catch (error) {
    throw invalidTemplateError(error instanceof Error ? error.message : String(error), { path });
  }
}

export function templatesRootForScope(scope: TemplateScope, workspaceRoot: string): string {
  return scope === "global" ? globalTemplatesDir() : projectTemplatesDir(workspaceRoot);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function walkTemplateFiles(root: string): Promise<TemplateFileEntry[]> {
  const output: TemplateFileEntry[] = [];
  const visit = async (directory: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isNotFound(error)) return;
      throw error;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue;
        await visit(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name === ".DS_Store" || entry.name === ".draft.json") continue;
      const fileStat = await stat(absolutePath);
      const path = relative(root, absolutePath).split(sep).join("/");
      output.push({ path, absolutePath, size: fileStat.size, mtimeMs: fileStat.mtimeMs });
    }
  };
  await visit(root);
  output.sort((left, right) => left.path.localeCompare(right.path));
  return output;
}

async function collectTemplateDirs(root: string): Promise<string[]> {
  const output: string[] = [];
  const seen = new Set<string>();
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (isNotFound(error)) return output;
    throw error;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || IGNORED_DIRECTORIES.has(entry.name)) continue;
    const direct = join(root, entry.name);
    if (await isFile(join(direct, "template.json"))) {
      if (!seen.has(direct)) {
        seen.add(direct);
        output.push(direct);
      }
      continue;
    }
    // Imported templates may be namespaced one level (`templates/<plugin>/<slug>`).
    let nested;
    try {
      nested = await readdir(direct, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of nested) {
      if (!child.isDirectory() || child.isSymbolicLink() || IGNORED_DIRECTORIES.has(child.name)) continue;
      const candidate = join(direct, child.name);
      if (!(await isFile(join(candidate, "template.json")))) continue;
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      output.push(candidate);
    }
  }
  output.sort((left, right) => left.localeCompare(right));
  return output;
}

async function computeRevision(files: TemplateFileEntry[]): Promise<string> {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file.path);
    hash.update("\0");
    hash.update(await readFile(file.absolutePath));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

function latestMtime(files: TemplateFileEntry[]): number | null {
  return files.reduce<number | null>((latest, file) => (
    latest === null || file.mtimeMs > latest ? file.mtimeMs : latest
  ), null);
}

function packageLimitIssues(files: TemplateFileEntry[]): TemplateValidationIssue[] {
  const issues: TemplateValidationIssue[] = [];
  if (files.length > TEMPLATE_MAX_FILES) {
    issues.push({
      severity: "error",
      code: "package_too_many_files",
      message: `Template package has ${files.length} files; the limit is ${TEMPLATE_MAX_FILES}`,
    });
  }
  const totalBytes = files.reduce((total, file) => total + file.size, 0);
  if (totalBytes > TEMPLATE_MAX_PACKAGE_BYTES) {
    issues.push({
      severity: "error",
      code: "package_too_large",
      message: `Template package is ${totalBytes} bytes; the limit is ${TEMPLATE_MAX_PACKAGE_BYTES}`,
    });
  }
  return issues;
}

function slugMismatchIssue(manifest: TemplateManifest, directory: string): TemplateValidationIssue | null {
  const folder = basename(directory);
  if (manifest.slug === folder) return null;
  return {
    severity: "error",
    code: "slug_mismatch",
    message: `Template slug "${manifest.slug}" does not match folder "${folder}"`,
    path: "slug",
  };
}

async function readTemplateInventory(
  root: string,
  directory: string,
  scope: TemplateScope,
): Promise<TemplateInventoryItem> {
  const files = await walkTemplateFiles(directory);
  const revision = await computeRevision(files).catch(() => "sha256:unavailable");
  const updatedAt = latestMtime(files);
  const relativePath = relative(root, directory).split(sep).join("/") || basename(directory);
  const id = `${scope}:${relativePath}`;
  const fallbackSlug = basename(directory);

  let manifest: TemplateManifest | null = null;
  let issues: TemplateValidationIssue[] = packageLimitIssues(files);
  try {
    const raw = JSON.parse(await readFile(join(directory, "template.json"), "utf8")) as unknown;
    const parsed = parseTemplateManifest(raw);
    manifest = parsed.manifest;
    issues.push(...parsed.issues);
  } catch (error) {
    issues.push({
      severity: "error",
      code: "invalid_manifest",
      message: error instanceof Error ? error.message : "template.json could not be read",
      path: "template.json",
    });
  }

  if (manifest) {
    const mismatch = slugMismatchIssue(manifest, directory);
    if (mismatch) issues.push(mismatch);
    issues.push(...validateTemplateFiles(manifest, files.map((file) => file.path)));
  }

  const firstError = issues.find((entry) => entry.severity === "error");
  return {
    id,
    slug: manifest?.slug ?? fallbackSlug,
    name: manifest?.name ?? fallbackSlug,
    description: manifest?.description ?? "",
    kind: manifest?.kind ?? "document",
    scope,
    tags: manifest?.tags ?? [],
    revision,
    updatedAt,
    path: directory,
    ...(firstError ? { error: firstError.message } : {}),
  };
}

async function safeTemplateDirectory(root: string, directory: string): Promise<string> {
  const realRoot = await realpath(root).catch(() => resolve(root));
  const realDirectory = await realpath(directory).catch(() => resolve(directory));
  if (realDirectory !== realRoot && !realDirectory.startsWith(realRoot + sep)) {
    throw new ApiError(403, "template_path_escape", "Template path escapes its root");
  }
  return realDirectory;
}

async function findTemplateDir(root: string, slug: string): Promise<string> {
  const safeSlug = assertTemplateSlug(slug);
  const direct = join(root, safeSlug);
  if (await isFile(join(direct, "template.json"))) return await safeTemplateDirectory(root, direct);

  const candidates = await collectTemplateDirs(root);
  const match = candidates.find((candidate) => basename(candidate) === safeSlug);
  if (!match) throw templateNotFoundError(safeSlug);
  return await safeTemplateDirectory(root, match);
}

async function readPackage(
  root: string,
  directory: string,
  scope: TemplateScope,
  options: { allowSlugMismatch?: boolean } = {},
): Promise<TemplatePackage> {
  const files = await walkTemplateFiles(directory);
  const revision = await computeRevision(files).catch(() => "sha256:unavailable");
  const updatedAt = latestMtime(files);
  const relativePath = relative(root, directory).split(sep).join("/") || basename(directory);
  const fallbackSlug = basename(directory);

  let manifest: TemplateManifest | null = null;
  let issues: TemplateValidationIssue[] = packageLimitIssues(files);
  try {
    const raw = JSON.parse(await readFile(join(directory, "template.json"), "utf8")) as unknown;
    const parsed = parseTemplateManifest(raw);
    manifest = parsed.manifest;
    issues.push(...parsed.issues);
  } catch (error) {
    issues.push({
      severity: "error",
      code: "invalid_manifest",
      message: error instanceof Error ? error.message : "template.json could not be read",
      path: "template.json",
    });
  }

  if (manifest) {
    if (!options.allowSlugMismatch) {
      const mismatch = slugMismatchIssue(manifest, directory);
      if (mismatch) issues.push(mismatch);
    }
    issues.push(...validateTemplateFiles(manifest, files.map((file) => file.path)));
  }

  const firstError = issues.find((entry) => entry.severity === "error");
  const item: TemplateInventoryItem = {
    id: `${scope}:${relativePath}`,
    slug: manifest?.slug ?? fallbackSlug,
    name: manifest?.name ?? fallbackSlug,
    description: manifest?.description ?? "",
    kind: manifest?.kind ?? "document",
    scope,
    tags: manifest?.tags ?? [],
    revision,
    updatedAt,
    path: directory,
    ...(firstError ? { error: firstError.message } : {}),
  };

  const templateFiles: TemplateFile[] = [];
  for (const file of files) {
    const mime = mimeTypeForTemplatePath(file.path);
    const entry: TemplateFile = { path: file.path, size: file.size, mime };
    if (file.size <= TEMPLATE_MAX_TEXT_FILE_BYTES && isTextTemplateMime(mime)) {
      entry.text = await readFile(file.absolutePath, "utf8");
    }
    templateFiles.push(entry);
  }

  return { item, manifest, files: templateFiles, issues };
}

export async function listTemplates(
  workspaceRoot: string,
  scope: TemplateInventoryScope,
): Promise<TemplateInventoryItem[]> {
  const roots: Array<{ root: string; scope: TemplateScope }> = scope === "all"
    ? [
        { root: projectTemplatesDir(workspaceRoot), scope: "workspace" },
        { root: globalTemplatesDir(), scope: "global" },
      ]
    : [{ root: templatesRootForScope(scope, workspaceRoot), scope }];

  const items: TemplateInventoryItem[] = [];
  for (const { root, scope: entryScope } of roots) {
    const directories = await collectTemplateDirs(root);
    for (const directory of directories) {
      try {
        items.push(await readTemplateInventory(root, directory, entryScope));
      } catch (error) {
        items.push({
          id: `${entryScope}:${relative(root, directory).split(sep).join("/")}`,
          slug: basename(directory),
          name: basename(directory),
          description: "",
          kind: "document",
          scope: entryScope,
          tags: [],
          revision: "sha256:unavailable",
          updatedAt: null,
          path: directory,
          error: error instanceof Error ? error.message : "Template could not be read",
        });
      }
    }
  }

  return items.sort((left, right) => {
    const leftTime = left.updatedAt ?? 0;
    const rightTime = right.updatedAt ?? 0;
    if (leftTime !== rightTime) return rightTime - leftTime;
    return left.name.localeCompare(right.name);
  });
}

export async function readTemplate(
  workspaceRoot: string,
  scope: TemplateScope,
  slug: string,
): Promise<TemplatePackage> {
  const root = templatesRootForScope(scope, workspaceRoot);
  const directory = await findTemplateDir(root, slug);
  return await readPackage(root, directory, scope);
}

export async function readTemplateCatalog(
  workspaceRoot: string,
  scope: TemplateInventoryScope,
): Promise<TemplateCatalogItem[]> {
  const roots: Array<{ root: string; scope: TemplateScope }> = scope === "all"
    ? [
        { root: projectTemplatesDir(workspaceRoot), scope: "workspace" },
        { root: globalTemplatesDir(), scope: "global" },
      ]
    : [{ root: templatesRootForScope(scope, workspaceRoot), scope }];

  const items: TemplateCatalogItem[] = [];
  for (const { root, scope: entryScope } of roots) {
    for (const directory of await collectTemplateDirs(root)) {
      try {
        const inventory = await readTemplateInventory(root, directory, entryScope);
        if (inventory.error) continue;
        const raw = JSON.parse(await readFile(join(directory, "template.json"), "utf8")) as unknown;
        const parsed = parseTemplateManifest(raw);
        if (!parsed.manifest) continue;
        items.push({
          slug: parsed.manifest.slug,
          name: parsed.manifest.name,
          kind: parsed.manifest.kind,
          description: parsed.manifest.description,
          tags: parsed.manifest.tags,
          whenToUse: parsed.manifest.generation.whenToUse,
          revision: inventory.revision,
          path: inventory.path,
        });
      } catch {
        // A broken template must not hide the rest of the catalog.
      }
    }
  }
  return items.sort((left, right) => left.name.localeCompare(right.name));
}

export async function updateTemplateMetadata(
  workspaceRoot: string,
  scope: TemplateScope,
  slug: string,
  update: { name?: string; description?: string; tags?: string[] },
): Promise<TemplatePackage> {
  const root = templatesRootForScope(scope, workspaceRoot);
  const directory = await findTemplateDir(root, slug);
  const manifestPath = join(directory, "template.json");
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
  } catch (error) {
    throw invalidTemplateError(error instanceof Error ? error.message : "template.json could not be read");
  }

  const next = {
    ...raw,
    ...(update.name !== undefined ? { name: update.name } : {}),
    ...(update.description !== undefined ? { description: update.description } : {}),
    ...(update.tags !== undefined ? { tags: update.tags } : {}),
  };
  const parsed = parseTemplateManifest(next);
  if (!parsed.manifest) {
    throw invalidTemplateError("Template metadata is invalid", { issues: parsed.issues });
  }
  const temporary = `${manifestPath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, `${JSON.stringify(parsed.manifest, null, 2)}\n`, "utf8");
  await rename(temporary, manifestPath);
  return await readPackage(root, directory, scope);
}

export async function deleteTemplate(
  workspaceRoot: string,
  scope: TemplateScope,
  slug: string,
): Promise<{ slug: string; path: string }> {
  const root = templatesRootForScope(scope, workspaceRoot);
  const directory = await findTemplateDir(root, slug);
  await rm(directory, { recursive: true, force: true });
  return { slug, path: directory };
}

export async function duplicateTemplate(input: {
  workspaceRoot: string;
  sourceScope: TemplateScope;
  slug: string;
  targetScope?: TemplateScope;
  targetSlug?: string;
  name?: string;
}): Promise<TemplateDuplicateResult> {
  const sourceRoot = templatesRootForScope(input.sourceScope, input.workspaceRoot);
  const sourceDir = await findTemplateDir(sourceRoot, input.slug);
  const source = await readPackage(sourceRoot, sourceDir, input.sourceScope);
  if (!source.manifest) {
    throw invalidTemplateError("Only a valid template can be duplicated", { issues: source.issues });
  }

  const targetScope = input.targetScope ?? input.sourceScope;
  const targetRoot = templatesRootForScope(targetScope, input.workspaceRoot);
  const requested = assertTemplateSlug(input.targetSlug?.trim() || `${source.manifest.slug}-copy`);
  let targetSlug = requested;
  let counter = 2;
  while (await pathExists(join(targetRoot, targetSlug))) {
    targetSlug = `${requested}-${counter}`;
    counter += 1;
    if (counter > 100) throw new ApiError(409, "template_duplicate_limit", "Could not find an available template slug");
  }

  await mkdir(targetRoot, { recursive: true });
  const targetDir = join(targetRoot, targetSlug);
  for (const file of await walkTemplateFiles(sourceDir)) {
    const targetPath = join(targetDir, file.path);
    await mkdir(dirname(targetPath), { recursive: true });
    await copyFile(file.absolutePath, targetPath);
  }

  const manifestPath = join(targetDir, "template.json");
  const raw = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
  const next = {
    ...raw,
    slug: targetSlug,
    name: input.name?.trim() || `${source.manifest.name} (cópia)`,
  };
  const parsed = parseTemplateManifest(next);
  if (!parsed.manifest) {
    await rm(targetDir, { recursive: true, force: true });
    throw invalidTemplateError("Duplicated template metadata is invalid", { issues: parsed.issues });
  }
  await writeFile(manifestPath, `${JSON.stringify(parsed.manifest, null, 2)}\n`, "utf8");
  return await readPackage(targetRoot, targetDir, targetScope);
}

async function safeFilePath(root: string, relativePath: string): Promise<string> {
  const safePath = safeRelativePath(relativePath);
  const absolutePath = join(root, safePath);
  const realRoot = await realpath(root).catch(() => resolve(root));
  const realFile = await realpath(absolutePath).catch(() => resolve(absolutePath));
  if (!realFile.startsWith(realRoot + sep)) {
    throw new ApiError(403, "template_path_escape", "Template file escapes its package");
  }
  return realFile;
}

async function readTextFile(root: string, relativePath: string): Promise<string> {
  const realFile = await safeFilePath(root, relativePath);
  const fileStat = await stat(realFile);
  if (fileStat.size > TEMPLATE_MAX_TEXT_FILE_BYTES) {
    throw new ApiError(413, "template_file_too_large", `Template file is too large: ${relativePath}`);
  }
  return await readFile(realFile, "utf8");
}

async function readAssetMap(directory: string, manifest: TemplateManifest): Promise<Record<string, TemplateAsset>> {
  const assets: Record<string, TemplateAsset> = {};
  const candidates = new Set(manifest.render.assets);
  for (const file of await walkTemplateFiles(directory)) {
    if (file.path.startsWith("assets/")) candidates.add(file.path);
  }
  for (const path of candidates) {
    try {
      const safePath = safeRelativePath(path);
      const absolutePath = await safeFilePath(directory, safePath);
      const fileStat = await stat(absolutePath);
      if (!fileStat.isFile() || fileStat.size > TEMPLATE_MAX_TEXT_FILE_BYTES * 2) continue;
      assets[safePath] = {
        data: await readFile(absolutePath),
        mime: mimeTypeForTemplatePath(safePath),
      };
    } catch {
      // Missing assets are reported by package validation before rendering.
    }
  }
  return assets;
}

async function readSampleData(
  directory: string,
  manifest: TemplateManifest,
  variant?: string,
): Promise<unknown> {
  const path = variant && manifest.render.sampleVariants[variant]
    ? manifest.render.sampleVariants[variant]
    : manifest.render.sampleData;
  try {
    return JSON.parse(await readTextFile(directory, path)) as unknown;
  } catch (error) {
    if (isNotFound(error)) return generateSampleData(manifest);
    if (error instanceof ApiError) throw error;
    throw invalidTemplateError("Template sample data is not valid JSON", {
      path,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function readTemplateDirectory(
  directory: string,
  scope: TemplateScope,
  id?: string,
  options: { allowSlugMismatch?: boolean } = { allowSlugMismatch: true },
): Promise<TemplatePackage> {
  const parsed = await readPackage(dirname(directory), directory, scope, options);
  return id ? { ...parsed, item: { ...parsed.item, id } } : parsed;
}

export async function renderTemplateAt(
  directory: string,
  manifest: TemplateManifest,
  input: { data?: unknown; variant?: string; highlightSlots?: boolean } = {},
): Promise<TemplateRenderResult> {
  const layout = await readTextFile(directory, manifest.render.layout);
  const styles = await Promise.all(manifest.render.styles.map(async (path) => ({
    path,
    content: await readTextFile(directory, path),
  })));
  const assets = await readAssetMap(directory, manifest);
  const data = input.data !== undefined
    ? input.data
    : await readSampleData(directory, manifest, input.variant);
  return renderTemplate({ manifest, layout, styles, assets, data, highlightSlots: input.highlightSlots });
}

export async function renderTemplatePackage(input: {
  workspaceRoot: string;
  scope: TemplateScope;
  slug: string;
  data?: unknown;
  variant?: string;
  highlightSlots?: boolean;
}): Promise<TemplateRenderResult & { revision: string }> {
  const root = templatesRootForScope(input.scope, input.workspaceRoot);
  const directory = await findTemplateDir(root, input.slug);
  const parsed = await readPackage(root, directory, input.scope);
  if (!parsed.manifest || parsed.issues.some((entry) => entry.severity === "error")) {
    throw invalidTemplateError("Template is invalid and cannot be rendered", { issues: parsed.issues });
  }
  const result = await renderTemplateAt(directory, parsed.manifest, {
    data: input.data,
    variant: input.variant,
    highlightSlots: input.highlightSlots,
  });
  return { ...result, revision: parsed.item.revision };
}
