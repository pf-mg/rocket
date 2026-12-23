/**
 * Skill Memory Manager
 *
 * Native, local and file-based operational memory for skills. A skill keeps
 * its original `SKILL.md` untouched; validated operational knowledge learned
 * during executions lives in a separate, versioned store:
 *
 *   .rocket/skill-memory/
 *     config.json                  workspace defaults
 *     <skill-name>/
 *       config.json                per-skill overrides
 *       memory.json                structured, authoritative knowledge
 *       operational.md             human-readable rendering of memory.json
 *       history/<timestamp>.md     snapshots written before each change
 *
 * The store lives outside the skill directory on purpose: reinstalling or
 * updating a skill rewrites (or replaces) its folder, and accumulated
 * knowledge must survive that. The directory is still local, inspectable and
 * scoped to the workspace where the operational knowledge was validated.
 *
 * This module is dependency-light because it is bundled into the OpenCode
 * plugin (`opencode-plugins/openwork-skill-memory.ts`) as well as imported by
 * the server.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  unlink,
} from "node:fs/promises";
import { homedir } from "node:os";
import { rocketWorkspacePaths } from "@openwork/paths";
import { basename, dirname, join, resolve } from "node:path";

export const SKILL_MEMORY_SCHEMA_VERSION = 1;
export const SKILL_MEMORY_DIRNAME = "skill-memory";

const MAX_PROCEDURES = 200;
const MAX_STEPS = 40;
const MAX_ERRORS = 100;
const MAX_FAILED = 100;
const MAX_REVISIONS = 100;
const MAX_HISTORY_FILES = 100;
const LOCK_STALE_MS = 10_000;
const LOCK_TIMEOUT_MS = 20_000;

export type SkillMemoryConfidence = "confirmed" | "provisional";
export type SkillMemorySource = "agent" | "user" | "imported";
export type SkillMemoryProcedureStatus = "active" | "superseded";

export type SkillMemoryConfig = {
  /** Load memory when a skill runs and expose the memory tools. */
  enabled: boolean;
  /** Persist validated agent proposals automatically. When false the memory is read-only for the agent. */
  automaticUpdates: boolean;
  /** Write a snapshot to history/ before every change. */
  preserveHistory: boolean;
};

export const DEFAULT_SKILL_MEMORY_CONFIG: SkillMemoryConfig = {
  // Defaults are compatible with existing skills: nothing is written unless
  // the agent explicitly proposes a validated update, and SKILL.md is never
  // modified. Memory only changes what the agent sees after loading a skill.
  enabled: true,
  automaticUpdates: true,
  preserveHistory: true,
};

export type SkillMemoryProcedure = {
  id: string;
  title: string;
  steps: string[];
  system?: string;
  urls: string[];
  selectors: Record<string, string>;
  navigation: string[];
  confidence: SkillMemoryConfidence;
  status: SkillMemoryProcedureStatus;
  discoveredAt: string;
  lastValidatedAt?: string;
  source: SkillMemorySource;
  notes?: string;
  supersededAt?: string;
};

export type SkillMemoryErrorEntry = {
  id: string;
  error: string;
  solution: string;
  confidence: SkillMemoryConfidence;
  discoveredAt: string;
  lastValidatedAt?: string;
  source: SkillMemorySource;
};

export type SkillMemoryFailedProcedure = {
  id: string;
  description: string;
  reason?: string;
  occurrences: number;
  firstFailedAt: string;
  lastFailedAt: string;
  source: SkillMemorySource;
};

export type SkillMemoryRevision = {
  at: string;
  source: SkillMemorySource;
  reason: string;
  summary: string;
};

export type SkillMemoryDocument = {
  schemaVersion: number;
  skill: string;
  skillSource?: {
    path?: string;
    sha256?: string;
    updatedAt?: string;
  };
  system?: string;
  createdAt: string;
  updatedAt: string;
  procedures: SkillMemoryProcedure[];
  errors: SkillMemoryErrorEntry[];
  failedProcedures: SkillMemoryFailedProcedure[];
  revisions: SkillMemoryRevision[];
};

export type SkillMemorySummary = {
  skill: string;
  enabled: boolean;
  hasMemory: boolean;
  updatedAt?: string;
  procedureCount: number;
  confirmedCount: number;
  provisionalCount: number;
  supersededCount: number;
  errorCount: number;
  failedCount: number;
  skillChanged: boolean;
};

export type SkillMemoryReadResult = {
  skill: string;
  config: SkillMemoryConfig;
  summary: SkillMemorySummary;
  document: SkillMemoryDocument | null;
  /** Rendered operational.md content (or the raw file if memory.json is unreadable). */
  markdown: string | null;
  /** Absolute path to memory.json. */
  memoryPath: string;
  warning?: string;
};

export type SkillMemoryProcedureInput = {
  id?: string;
  title: string;
  steps: string | string[];
  system?: string;
  urls?: string[];
  selectors?: Record<string, string>;
  navigation?: string | string[];
  confidence?: SkillMemoryConfidence;
  source?: SkillMemorySource;
  notes?: string;
};

export type SkillMemoryErrorInput = {
  id?: string;
  error: string;
  solution: string;
  confidence?: SkillMemoryConfidence;
  source?: SkillMemorySource;
};

export type SkillMemoryFailedInput = {
  id?: string;
  description: string;
  reason?: string;
  source?: SkillMemorySource;
};

export type SkillMemoryUpdateInput = {
  reason?: string;
  note?: string;
  system?: string;
  procedures?: SkillMemoryProcedureInput[];
  errors?: SkillMemoryErrorInput[];
  failedProcedures?: SkillMemoryFailedInput[];
  /** Procedure ids or titles to mark obsolete (kept in history, never deleted). */
  supersede?: string[];
  /** Procedure ids or titles that were observed working again. */
  validate?: string[];
};

export type SkillMemoryWriteResult = {
  ok: true;
  changed: boolean;
  skill: string;
  updatedAt: string;
  changes: string[];
  warnings: string[];
  memoryPath: string;
  operationalPath: string;
  historyPath?: string;
};

export type ApplySkillMemoryUpdateOptions = {
  now?: Date;
  source?: SkillMemorySource;
  skillDir?: string;
  /** Used by server-side/user explicitly authorized writes. */
  allowWhenAutomaticUpdatesDisabled?: boolean;
};

export class SkillMemoryError extends Error {
  readonly code: string;

  constructor(message: string, code = "skill_memory_error") {
    super(message);
    this.name = "SkillMemoryError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string | undefined {
  return isRecord(error) && typeof error.code === "string" ? error.code : undefined;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return null;
    throw error;
  }
}

async function readJsonIfExists(path: string): Promise<unknown> {
  const raw = await readTextIfExists(path);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function asText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function asTextList(value: unknown, maxItems: number, maxLength: number): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\r?\n/)
      : [];
  const result: string[] = [];
  for (const entry of raw) {
    const text = asText(entry, maxLength);
    if (!text) continue;
    result.push(text);
    if (result.length >= maxItems) break;
  }
  return result;
}

function normalizeStepList(value: unknown): string[] {
  return asTextList(value, MAX_STEPS, 2_000)
    .map((step) => step.replace(/^\s*(?:\d+[.)]|[-*+])\s+/, "").trim())
    .filter(Boolean);
}

function asIso(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

function uniqueStrings(values: string[], maxItems = 20): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const text = value.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= maxItems) break;
  }
  return result;
}

function slugify(value: string, maxLength = 48): string {
  const slug = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug || "item";
}

function safeId(value: unknown, fallback: string): string {
  const text = asText(value, 80).toLowerCase();
  if (text && /^[a-z0-9][a-z0-9._-]*$/.test(text)) return text;
  return fallback;
}

function normalizeSelectors(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const selectors: Record<string, string> = {};
  let count = 0;
  for (const [key, raw] of Object.entries(value)) {
    const name = asText(key, 200);
    const selector = asText(raw, 500);
    if (!name || !selector) continue;
    selectors[name] = selector;
    count += 1;
    if (count >= 50) break;
  }
  return selectors;
}

function normalizeConfidence(value: unknown, fallback: SkillMemoryConfidence = "provisional"): SkillMemoryConfidence {
  return value === "confirmed" || value === "provisional" ? value : fallback;
}

function normalizeSource(value: unknown, fallback: SkillMemorySource = "agent"): SkillMemorySource {
  return value === "agent" || value === "user" || value === "imported" ? value : fallback;
}

const SAFE_SKILL_REF_REGEX = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/;

/**
 * Skill names come from two surfaces: the folder name used by the Library and
 * the frontmatter `name` used by OpenCode. They may differ in case (for
 * example `foo-bar-IDEAL` vs `foo-bar-ideal`). Memory keys are lowercased and,
 * when the skill directory is known, based on the folder name so both surfaces
 * resolve to the same store.
 */
export function canonicalSkillMemoryKey(name: string, skillDir?: string): string {
  const trimmed = String(name ?? "").trim();
  if (!trimmed || trimmed.length > 128 || !SAFE_SKILL_REF_REGEX.test(trimmed)) {
    throw new SkillMemoryError(
      `Invalid skill name "${trimmed}". Use the exact name from the available skills list.`,
      "invalid_skill_name",
    );
  }
  const folder = skillDir ? basename(resolve(skillDir)).trim() : "";
  const key = folder && SAFE_SKILL_REF_REGEX.test(folder) ? folder : trimmed;
  return key.toLowerCase();
}

/**
 * Memory follows the project root that owns `.rocket`, not the process cwd.
 * When no marker is found we keep the caller's directory.
 */
export async function findSkillMemoryWorkspaceRoot(start: string): Promise<string> {
  const initial = resolve(start);
  let current = initial;
  while (true) {
    if (await pathExists(rocketWorkspacePaths(current).dir)) return current;
    if (await pathExists(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return initial;
    current = parent;
  }
}

export function skillMemoryRoot(workspaceRoot: string): string {
  return rocketWorkspacePaths(workspaceRoot).skillMemory;
}

export function skillMemoryDirectory(workspaceRoot: string, skillName: string, skillDir?: string): string {
  return join(skillMemoryRoot(workspaceRoot), canonicalSkillMemoryKey(skillName, skillDir));
}

function configPath(root: string, skillName?: string): string {
  return skillName
    ? join(skillMemoryRoot(root), skillName, "config.json")
    : join(skillMemoryRoot(root), "config.json");
}

function pickConfig(value: unknown): Partial<SkillMemoryConfig> {
  if (!isRecord(value)) return {};
  const picked: Partial<SkillMemoryConfig> = {};
  if (typeof value.enabled === "boolean") picked.enabled = value.enabled;
  if (typeof value.automaticUpdates === "boolean") picked.automaticUpdates = value.automaticUpdates;
  if (typeof value.preserveHistory === "boolean") picked.preserveHistory = value.preserveHistory;
  return picked;
}

function applySkillMemoryEnv(config: SkillMemoryConfig): SkillMemoryConfig {
  if (process.env.OPENWORK_SKILL_MEMORY_DISABLED === "1") {
    config.enabled = false;
  }
  return config;
}

async function readWorkspaceConfigAt(root: string): Promise<SkillMemoryConfig> {
  const workspace = pickConfig(await readJsonIfExists(configPath(root)));
  return applySkillMemoryEnv({ ...DEFAULT_SKILL_MEMORY_CONFIG, ...workspace });
}

async function readSkillOverridesAt(root: string, skill: string): Promise<Partial<SkillMemoryConfig>> {
  return pickConfig(await readJsonIfExists(configPath(root, skill)));
}

/** Effective configuration for the workspace, before per-skill overrides. */
export async function readWorkspaceSkillMemoryConfig(workspaceRoot: string): Promise<SkillMemoryConfig> {
  const root = await findSkillMemoryWorkspaceRoot(workspaceRoot);
  return readWorkspaceConfigAt(root);
}

/** Effective workspace + per-skill configuration, with environment kill switch. */
export async function readSkillMemoryConfig(
  workspaceRoot: string,
  skillName?: string,
  skillDir?: string,
): Promise<SkillMemoryConfig> {
  const root = await findSkillMemoryWorkspaceRoot(workspaceRoot);
  const workspace = await readWorkspaceConfigAt(root);
  if (!skillName) return workspace;
  const skill = canonicalSkillMemoryKey(skillName, skillDir);
  return applySkillMemoryEnv({
    ...workspace,
    ...await readSkillOverridesAt(root, skill),
  });
}

export async function mergeSkillMemoryConfig(
  workspaceRoot: string,
  skillName: string,
  workspaceConfig: SkillMemoryConfig,
  skillDir?: string,
): Promise<SkillMemoryConfig> {
  const root = await findSkillMemoryWorkspaceRoot(workspaceRoot);
  const skill = canonicalSkillMemoryKey(skillName, skillDir);
  return applySkillMemoryEnv({
    ...workspaceConfig,
    ...await readSkillOverridesAt(root, skill),
  });
}

export async function writeSkillMemoryConfig(
  workspaceRoot: string,
  skillName: string,
  patch: Partial<SkillMemoryConfig>,
  skillDir?: string,
): Promise<SkillMemoryConfig> {
  const root = await findSkillMemoryWorkspaceRoot(workspaceRoot);
  const skill = canonicalSkillMemoryKey(skillName, skillDir);
  const path = configPath(root, skill);
  const current = await readJsonIfExists(path);
  const existing = isRecord(current) ? current : {};
  const next = {
    ...existing,
    ...pickConfig(patch),
    updatedAt: new Date().toISOString(),
  };
  await mkdir(dirname(path), { recursive: true });
  await atomicWriteText(path, `${JSON.stringify(next, null, 2)}\n`);
  return readSkillMemoryConfig(root, skill);
}

function normalizeStoredProcedure(value: unknown, index: number, nowIso: string): SkillMemoryProcedure | null {
  if (!isRecord(value)) return null;
  const title = asText(value.title, 500);
  if (!title) return null;
  const steps = normalizeStepList(value.steps);
  if (steps.length === 0) return null;
  return {
    id: safeId(value.id, slugify(`${title}-${index + 1}`)),
    title,
    steps,
    system: asText(value.system, 500) || undefined,
    urls: uniqueStrings(asTextList(value.urls, 20, 2_048)),
    selectors: normalizeSelectors(value.selectors),
    navigation: asTextList(value.navigation, 20, 1_000),
    confidence: normalizeConfidence(value.confidence),
    status: value.status === "superseded" ? "superseded" : "active",
    discoveredAt: asIso(value.discoveredAt, nowIso),
    lastValidatedAt: value.lastValidatedAt ? asIso(value.lastValidatedAt, nowIso) : undefined,
    source: normalizeSource(value.source),
    notes: asText(value.notes, 2_000) || undefined,
    supersededAt: value.supersededAt ? asIso(value.supersededAt, nowIso) : undefined,
  };
}

function normalizeStoredError(value: unknown, index: number, nowIso: string): SkillMemoryErrorEntry | null {
  if (!isRecord(value)) return null;
  const error = asText(value.error, 2_000);
  const solution = asText(value.solution, 4_000);
  if (!error || !solution) return null;
  return {
    id: safeId(value.id, slugify(`error-${error}-${index + 1}`)),
    error,
    solution,
    confidence: normalizeConfidence(value.confidence),
    discoveredAt: asIso(value.discoveredAt, nowIso),
    lastValidatedAt: value.lastValidatedAt ? asIso(value.lastValidatedAt, nowIso) : undefined,
    source: normalizeSource(value.source),
  };
}

function normalizeStoredFailed(value: unknown, index: number, nowIso: string): SkillMemoryFailedProcedure | null {
  if (!isRecord(value)) return null;
  const description = asText(value.description, 2_000);
  if (!description) return null;
  return {
    id: safeId(value.id, slugify(`failed-${description}-${index + 1}`)),
    description,
    reason: asText(value.reason, 2_000) || undefined,
    occurrences: Math.max(1, Math.trunc(Number(value.occurrences) || 1)),
    firstFailedAt: asIso(value.firstFailedAt, nowIso),
    lastFailedAt: asIso(value.lastFailedAt, nowIso),
    source: normalizeSource(value.source),
  };
}

function normalizeStoredRevision(value: unknown, nowIso: string): SkillMemoryRevision | null {
  if (!isRecord(value)) return null;
  const summary = asText(value.summary, 2_000);
  if (!summary) return null;
  return {
    at: asIso(value.at, nowIso),
    source: normalizeSource(value.source),
    reason: asText(value.reason, 500) || "update",
    summary,
  };
}

function dedupeIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.map((item) => {
    let id = item.id;
    let suffix = 2;
    while (seen.has(id)) id = `${item.id}-${suffix++}`;
    seen.add(id);
    return id === item.id ? item : { ...item, id };
  });
}

function normalizeDocument(value: unknown, skill: string, nowIso: string): SkillMemoryDocument {
  const record = isRecord(value) ? value : {};
  const procedures = dedupeIds((Array.isArray(record.procedures) ? record.procedures : [])
    .map((entry, index) => normalizeStoredProcedure(entry, index, nowIso))
    .filter((entry): entry is SkillMemoryProcedure => entry !== null)
    .slice(0, MAX_PROCEDURES));
  const errors = dedupeIds((Array.isArray(record.errors) ? record.errors : [])
    .map((entry, index) => normalizeStoredError(entry, index, nowIso))
    .filter((entry): entry is SkillMemoryErrorEntry => entry !== null)
    .slice(0, MAX_ERRORS));
  const failedProcedures = dedupeIds((Array.isArray(record.failedProcedures) ? record.failedProcedures : [])
    .map((entry, index) => normalizeStoredFailed(entry, index, nowIso))
    .filter((entry): entry is SkillMemoryFailedProcedure => entry !== null)
    .slice(0, MAX_FAILED));
  const revisions = (Array.isArray(record.revisions) ? record.revisions : [])
    .map((entry) => normalizeStoredRevision(entry, nowIso))
    .filter((entry): entry is SkillMemoryRevision => entry !== null)
    .slice(-MAX_REVISIONS);

  return {
    ...record,
    schemaVersion: SKILL_MEMORY_SCHEMA_VERSION,
    skill,
    skillSource: isRecord(record.skillSource)
      ? {
          path: asText(record.skillSource.path, 2_000) || undefined,
          sha256: asText(record.skillSource.sha256, 128) || undefined,
          updatedAt: record.skillSource.updatedAt
            ? asIso(record.skillSource.updatedAt, nowIso)
            : undefined,
        }
      : undefined,
    system: asText(record.system, 500) || undefined,
    createdAt: asIso(record.createdAt, nowIso),
    updatedAt: asIso(record.updatedAt, nowIso),
    procedures,
    errors,
    failedProcedures,
    revisions,
  } as SkillMemoryDocument;
}

function createDocument(skill: string, now: Date): SkillMemoryDocument {
  const iso = now.toISOString();
  return {
    schemaVersion: SKILL_MEMORY_SCHEMA_VERSION,
    skill,
    createdAt: iso,
    updatedAt: iso,
    procedures: [],
    errors: [],
    failedProcedures: [],
    revisions: [],
  };
}

async function loadDocument(dir: string, skill: string, nowIso: string): Promise<{
  document: SkillMemoryDocument | null;
  rawMarkdown: string | null;
  rawJson: string | null;
  warning?: string;
}> {
  const raw = await readTextIfExists(join(dir, "memory.json"));
  const markdown = await readTextIfExists(join(dir, "operational.md"));
  if (!raw) {
    return { document: null, rawMarkdown: markdown, rawJson: null };
  }
  try {
    const parsed = JSON.parse(raw);
    return {
      document: normalizeDocument(parsed, skill, nowIso),
      rawMarkdown: markdown,
      rawJson: raw,
    };
  } catch {
    return {
      document: null,
      rawMarkdown: markdown,
      rawJson: raw,
      warning:
        `Skill memory at ${join(dir, "memory.json")} is not valid JSON. ` +
        "The previous knowledge was preserved; call skill_memory_update to repair it.",
    };
  }
}

async function hashFile(path: string): Promise<string | undefined> {
  try {
    const content = await readFile(path);
    return createHash("sha256").update(content).digest("hex");
  } catch {
    return undefined;
  }
}

async function skillDirsUnder(root: string): Promise<string[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name));
  } catch {
    return [];
  }
}

async function readSkillFrontmatterName(skillPath: string): Promise<string | null> {
  try {
    const raw = await readFile(skillPath, "utf8");
    const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!frontmatter) return null;
    const line = frontmatter[1].split(/\r?\n/).find((entry) => /^name\s*:/.test(entry.trim()));
    if (!line) return null;
    const value = line.slice(line.indexOf(":") + 1).trim().replace(/^["']|["']$/g, "");
    return value || null;
  } catch {
    return null;
  }
}

/** Global and project roots in the same order the Library uses. */
export function skillSearchRoots(workspaceRoot: string): string[] {
  const roots: string[] = [
    rocketWorkspacePaths(workspaceRoot).skills,
  ];
  const xdgConfigHome = process.env.XDG_CONFIG_HOME?.trim();
  if (xdgConfigHome) {
    roots.push(join(xdgConfigHome, "opencode", "skills"));
  }
  const opencodeConfigDir = process.env.OPENCODE_CONFIG_DIR?.trim();
  if (opencodeConfigDir) {
    roots.push(join(opencodeConfigDir, "skills"));
    roots.push(join(opencodeConfigDir, "opencode", "skills"));
  }
  roots.push(
    join(homedir(), ".config", "opencode", "skills"),
    join(homedir(), ".claude", "skills"),
    join(homedir(), ".agents", "skills"),
    join(homedir(), ".agent", "skills"),
  );
  return [...new Set(roots.map((root) => resolve(root)))];
}

async function matchesSkillDir(dir: string, normalizedName: string): Promise<boolean> {
  const skillPath = join(dir, "SKILL.md");
  if (!(await pathExists(skillPath))) return false;
  if (basename(dir).toLowerCase() === normalizedName) return true;
  const frontmatterName = await readSkillFrontmatterName(skillPath);
  return frontmatterName?.toLowerCase() === normalizedName;
}

async function findSkillDirInRoot(root: string, normalizedName: string): Promise<string | null> {
  for (const dir of await skillDirsUnder(root)) {
    if (await matchesSkillDir(dir, normalizedName)) return dir;
    for (const nested of await skillDirsUnder(dir)) {
      if (await matchesSkillDir(nested, normalizedName)) return nested;
    }
  }
  return null;
}

/**
 * Resolve a skill name (folder or frontmatter spelling) to the directory that
 * contains SKILL.md. Case-insensitive because the Library uses folder names
 * while OpenCode exposes the frontmatter name.
 */
export async function resolveSkillDirByName(
  workspaceRoot: string,
  skillName: string,
): Promise<string | null> {
  const normalized = String(skillName ?? "").trim().toLowerCase();
  if (!normalized) return null;
  for (const root of skillSearchRoots(workspaceRoot)) {
    const found = await findSkillDirInRoot(root, normalized);
    if (found) return found;
  }
  return null;
}

async function resolveSkillSource(
  workspaceRoot: string,
  skill: string,
  explicitSkillDir?: string,
): Promise<{ path?: string; sha256?: string; updatedAt?: string }> {
  const dir = explicitSkillDir ?? await resolveSkillDirByName(workspaceRoot, skill);
  if (!dir) return {};
  const path = join(dir, "SKILL.md");
  if (!(await pathExists(path))) return {};
  const info = await stat(path);
  return {
    path,
    sha256: await hashFile(path),
    updatedAt: info.mtime.toISOString(),
  };
}

export function summarizeSkillMemory(
  skill: string,
  document: SkillMemoryDocument | null,
  config: SkillMemoryConfig,
  currentSkillHash?: string,
): SkillMemorySummary {
  const procedures = document?.procedures ?? [];
  const active = procedures.filter((procedure) => procedure.status === "active");
  return {
    skill,
    enabled: config.enabled,
    hasMemory: Boolean(document),
    updatedAt: document?.updatedAt,
    procedureCount: active.length,
    confirmedCount: active.filter((procedure) => procedure.confidence === "confirmed").length,
    provisionalCount: active.filter((procedure) => procedure.confidence === "provisional").length,
    supersededCount: procedures.length - active.length,
    errorCount: document?.errors.length ?? 0,
    failedCount: document?.failedProcedures.length ?? 0,
    skillChanged: Boolean(
      document?.skillSource?.sha256 &&
      currentSkillHash &&
      document.skillSource.sha256 !== currentSkillHash,
    ),
  };
}

export type ReadSkillMemoryOptions = {
  skillDir?: string;
  workspaceConfig?: SkillMemoryConfig;
  checkSkillSource?: boolean;
};

export async function readSkillMemory(
  workspaceRoot: string,
  skillName: string,
  options: ReadSkillMemoryOptions = {},
): Promise<SkillMemoryReadResult> {
  const skill = canonicalSkillMemoryKey(skillName, options.skillDir);
  const root = await findSkillMemoryWorkspaceRoot(workspaceRoot);
  const config = options.workspaceConfig
    ? await mergeSkillMemoryConfig(root, skill, options.workspaceConfig, options.skillDir)
    : await readSkillMemoryConfig(root, skill, options.skillDir);
  const dir = join(skillMemoryRoot(root), skill);
  const nowIso = new Date().toISOString();
  const loaded = await loadDocument(dir, skill, nowIso);
  let document = loaded.document;

  let skillChanged = false;
  if (document && options.checkSkillSource) {
    const source = await resolveSkillSource(root, skill, options.skillDir);
    if (document.skillSource?.sha256 && source.sha256 && document.skillSource.sha256 !== source.sha256) {
      skillChanged = true;
    }
    if (source.path && !document.skillSource?.path) {
      document = { ...document, skillSource: source };
    }
  }

  const summary = summarizeSkillMemory(skill, document, config);
  if (skillChanged) summary.skillChanged = true;

  return {
    skill,
    config,
    summary,
    document,
    markdown: loaded.rawMarkdown ?? (document ? renderSkillMemoryMarkdown(document) : null),
    memoryPath: join(dir, "memory.json"),
    ...(loaded.warning ? { warning: loaded.warning } : {}),
  };
}

export async function readSkillMemorySummary(
  workspaceRoot: string,
  skillName: string,
  options: { workspaceConfig?: SkillMemoryConfig; skillDir?: string } = {},
): Promise<SkillMemorySummary> {
  const result = await readSkillMemory(workspaceRoot, skillName, {
    workspaceConfig: options.workspaceConfig,
    skillDir: options.skillDir,
    checkSkillSource: false,
  });
  return result.summary;
}

/** List the skills that already have a memory document, newest first. */
export async function listSkillMemories(workspaceRoot: string): Promise<SkillMemorySummary[]> {
  const root = await findSkillMemoryWorkspaceRoot(workspaceRoot);
  const config = await readSkillMemoryConfig(root);
  if (!config.enabled) return [];
  let entries: string[] = [];
  try {
    entries = (await readdir(skillMemoryRoot(root), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && SAFE_SKILL_REF_REGEX.test(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  const summaries = await Promise.all(entries.map(async (skill) => {
    try {
      return await readSkillMemorySummary(root, skill, { workspaceConfig: config });
    } catch {
      return null;
    }
  }));
  return summaries
    .filter((summary): summary is SkillMemorySummary => summary !== null && summary.hasMemory && summary.enabled)
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.skill.localeCompare(b.skill));
}

function findByRef(document: SkillMemoryDocument, ref: string): SkillMemoryProcedure | undefined {
  const normalized = ref.trim().toLowerCase();
  if (!normalized) return undefined;
  return document.procedures.find((procedure) => procedure.id === ref.trim())
    ?? document.procedures.find((procedure) => procedure.id.toLowerCase() === normalized)
    ?? document.procedures.find((procedure) => procedure.title.toLowerCase() === normalized)
    ?? document.procedures.find((procedure) => slugify(procedure.title) === slugify(ref));
}

function normalizeProcedureInput(
  input: SkillMemoryProcedureInput,
  index: number,
  now: Date,
): SkillMemoryProcedure {
  const title = asText(input?.title, 500);
  if (!title) {
    throw new SkillMemoryError(`Procedure ${index + 1} is missing a title.`, "invalid_procedure");
  }
  const steps = normalizeStepList(input.steps);
  if (steps.length === 0) {
    throw new SkillMemoryError(`Procedure "${title}" needs at least one concrete step.`, "invalid_procedure");
  }
  const iso = now.toISOString();
  const confidence = normalizeConfidence(input.confidence);
  return {
    id: safeId(input.id, slugify(title)),
    title,
    steps,
    system: asText(input.system, 500) || undefined,
    urls: uniqueStrings(asTextList(input.urls, 20, 2_048)),
    selectors: normalizeSelectors(input.selectors),
    navigation: asTextList(input.navigation, 20, 1_000),
    confidence,
    status: "active",
    discoveredAt: iso,
    lastValidatedAt: confidence === "confirmed" ? iso : undefined,
    source: normalizeSource(input.source),
    notes: asText(input.notes, 2_000) || undefined,
  };
}

function unionProcedureUrls(existing: string[], incoming: string[]): string[] {
  return uniqueStrings([...existing, ...incoming], 20);
}

function mergeProcedure(
  existing: SkillMemoryProcedure,
  incoming: SkillMemoryProcedure,
  nowIso: string,
  warnings: string[],
): void {
  const wasConfirmed = existing.confidence === "confirmed";
  if (existing.status === "superseded" && incoming.confidence !== "confirmed") {
    warnings.push(
      `Procedure "${existing.title}" is marked obsolete; a provisional update did not revive it. ` +
      "Use confidence=confirmed only after observing the procedure working.",
    );
    return;
  }
  if (wasConfirmed && incoming.confidence === "provisional") {
    // Never downgrade or overwrite validated knowledge with an unvalidated
    // observation. Additive details are safe to merge.
    existing.urls = unionProcedureUrls(existing.urls, incoming.urls);
    existing.selectors = { ...existing.selectors, ...incoming.selectors };
    existing.navigation = existing.navigation.length ? existing.navigation : incoming.navigation;
    if (incoming.notes && !existing.notes) existing.notes = incoming.notes;
    warnings.push(
      `Kept the previously confirmed version of "${existing.title}". ` +
      "Provisional observations cannot overwrite validated steps.",
    );
    return;
  }

  existing.title = incoming.title;
  existing.steps = incoming.steps;
  existing.system = incoming.system ?? existing.system;
  existing.urls = unionProcedureUrls(existing.urls, incoming.urls);
  existing.selectors = { ...existing.selectors, ...incoming.selectors };
  if (incoming.navigation.length) existing.navigation = incoming.navigation;
  if (incoming.notes) existing.notes = incoming.notes;
  existing.confidence = incoming.confidence;
  existing.source = incoming.source;
  if (incoming.confidence === "confirmed") {
    existing.lastValidatedAt = nowIso;
    if (existing.status === "superseded") {
      existing.status = "active";
      delete existing.supersededAt;
    }
  }
}

function normalizeErrorInput(
  input: SkillMemoryErrorInput,
  index: number,
  now: Date,
): SkillMemoryErrorEntry {
  const error = asText(input?.error, 2_000);
  const solution = asText(input?.solution, 4_000);
  if (!error || !solution) {
    throw new SkillMemoryError(
      `Known error ${index + 1} needs both "error" and "solution".`,
      "invalid_error",
    );
  }
  const iso = now.toISOString();
  const confidence = normalizeConfidence(input.confidence);
  return {
    id: safeId(input.id, slugify(`error-${error}`)),
    error,
    solution,
    confidence,
    discoveredAt: iso,
    lastValidatedAt: confidence === "confirmed" ? iso : undefined,
    source: normalizeSource(input.source),
  };
}

function normalizeFailedInput(
  input: SkillMemoryFailedInput,
  index: number,
  now: Date,
): SkillMemoryFailedProcedure {
  const description = asText(input?.description, 2_000);
  if (!description) {
    throw new SkillMemoryError(
      `Failed procedure ${index + 1} needs a description.`,
      "invalid_failed_procedure",
    );
  }
  const iso = now.toISOString();
  return {
    id: safeId(input.id, slugify(`failed-${description}`)),
    description,
    reason: asText(input.reason, 2_000) || undefined,
    occurrences: 1,
    firstFailedAt: iso,
    lastFailedAt: iso,
    source: normalizeSource(input.source),
  };
}

function historyFileName(at: Date): string {
  return `${at.toISOString().replace(/[:.]/g, "-")}.md`;
}

async function writeInvalidMemorySnapshot(
  dir: string,
  rawJson: string,
  at: Date,
): Promise<string> {
  const historyDir = join(dir, "history");
  await mkdir(historyDir, { recursive: true });
  const base = historyFileName(at).replace(/\.md$/, "-invalid.json");
  let path = join(historyDir, base);
  let suffix = 2;
  while (await pathExists(path)) {
    path = join(historyDir, base.replace(/\.json$/, `-${suffix++}.json`));
  }
  await atomicWriteText(path, rawJson.endsWith("\n") ? rawJson : `${rawJson}\n`);
  return path;
}

async function writeHistorySnapshot(
  dir: string,
  documentBefore: SkillMemoryDocument | null,
  documentAfter: SkillMemoryDocument,
  at: Date,
  reason: string,
  summary: string,
): Promise<string> {
  const historyDir = join(dir, "history");
  await mkdir(historyDir, { recursive: true });
  const base = historyFileName(at);
  let path = join(historyDir, base);
  let suffix = 2;
  while (await pathExists(path)) {
    path = join(historyDir, base.replace(/\.md$/, `-${suffix++}.md`));
  }
  const snapshot = documentBefore ?? documentAfter;
  const header = [
    "# Skill memory history",
    "",
    `- Skill: \`${snapshot.skill}\``,
    `- Recorded at: ${at.toISOString()}`,
    `- Reason: ${reason || "update"}`,
    `- Changes: ${summary || "none"}`,
    "",
    "---",
    "",
    renderSkillMemoryMarkdown(snapshot),
  ].join("\n");
  await atomicWriteText(path, header.endsWith("\n") ? header : `${header}\n`);
  await pruneHistory(historyDir);
  return path;
}

async function pruneHistory(historyDir: string): Promise<void> {  try {
    const entries = (await readdir(historyDir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort();
    const excess = entries.length - MAX_HISTORY_FILES;
    if (excess <= 0) return;
    await Promise.all(entries.slice(0, excess).map((name) => rm(join(historyDir, name), { force: true })));
  } catch {
    // History pruning is best effort; never fail a memory update because of it.
  }
}

async function withMemoryLock<T>(dir: string, action: () => Promise<T>): Promise<T> {
  await mkdir(dir, { recursive: true });
  const lockPath = join(dir, ".lock");
  const startedAt = Date.now();
  while (true) {
    try {
      const handle = await open(lockPath, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }), "utf8");
      } finally {
        await handle.close();
      }
      break;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
      let stale = false;
      try {
        const info = await stat(lockPath);
        stale = Date.now() - info.mtimeMs > LOCK_STALE_MS;
      } catch {
        continue;
      }
      if (stale) {
        await unlink(lockPath).catch(() => {});
        continue;
      }
      if (Date.now() - startedAt > LOCK_TIMEOUT_MS) {
        throw new SkillMemoryError(
          "Skill memory is locked by another update. Try again in a moment.",
          "skill_memory_locked",
        );
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20 + Math.floor(Math.random() * 30)));
    }
  }

  try {
    return await action();
  } finally {
    await unlink(lockPath).catch(() => {});
  }
}

async function atomicWriteText(path: string, content: string): Promise<void> {
  const dir = dirname(path);
  const tmp = join(dir, `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const handle = await open(tmp, "w", 0o600);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

async function atomicWriteJson(path: string, value: unknown): Promise<void> {
  await atomicWriteText(path, `${JSON.stringify(value, null, 2)}\n`);
}

function formatDate(value: string | undefined): string {
  if (!value) return "not recorded";
  return value.replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

function procedureLines(procedure: SkillMemoryProcedure): string[] {
  const lines = [
    `### ${procedure.title}`,
    "",
    `- Id: \`${procedure.id}\``,
    `- Confidence: ${procedure.confidence}`,
    `- Status: ${procedure.status}`,
    `- Source: ${procedure.source}`,
    `- Discovered: ${formatDate(procedure.discoveredAt)}`,
    `- Last validated: ${formatDate(procedure.lastValidatedAt)}`,
  ];
  if (procedure.system) lines.push(`- System: ${procedure.system}`);
  if (procedure.urls.length) lines.push(`- URLs: ${procedure.urls.join(", ")}`);
  if (procedure.navigation.length) {
    lines.push(`- Navigation: ${procedure.navigation.join(" | ")}`);
  }
  if (Object.keys(procedure.selectors).length) {
    lines.push(
      `- Selectors: ${Object.entries(procedure.selectors).map(([key, value]) => `\`${key}\` = \`${value}\``).join(", ")}`,
    );
  }
  if (procedure.notes) lines.push(`- Notes: ${procedure.notes}`);
  if (procedure.supersededAt) lines.push(`- Superseded at: ${formatDate(procedure.supersededAt)}`);
  lines.push("", "Steps:", "");
  procedure.steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
  lines.push("");
  return lines;
}

/** Stable human-readable rendering used for operational.md and history snapshots. */
export function renderSkillMemoryMarkdown(document: SkillMemoryDocument): string {
  const active = document.procedures.filter((procedure) => procedure.status === "active");
  const superseded = document.procedures.filter((procedure) => procedure.status !== "active");
  const confirmed = active.filter((procedure) => procedure.confidence === "confirmed");
  const provisional = active.filter((procedure) => procedure.confidence === "provisional");

  const lines: string[] = [
    `# Operational memory: ${document.skill}`,
    "",
    "> Managed by Rocket Skill Memory. This complements the skill's SKILL.md; it never replaces it.",
    "> Knowledge is only promoted to confirmed after it was observed working.",
    "",
    `- Schema: ${document.schemaVersion}`,
    `- Updated: ${formatDate(document.updatedAt)}`,
  ];
  if (document.system) lines.push(`- System / site: ${document.system}`);
  if (document.skillSource?.path) lines.push(`- Skill source: ${document.skillSource.path}`);
  if (document.skillSource?.sha256) {
    lines.push(`- Skill source sha256: ${document.skillSource.sha256}`);
  }
  lines.push("");

  if (confirmed.length) {
    lines.push("## Confirmed procedures", "");
    for (const procedure of confirmed) lines.push(...procedureLines(procedure));
  }
  if (provisional.length) {
    lines.push("## Provisional procedures", "");
    lines.push("> Not yet validated enough to treat as reliable. Confirm before relying on them.", "");
    for (const procedure of provisional) lines.push(...procedureLines(procedure));
  }
  if (!active.length) {
    lines.push("## Procedures", "", "No active procedural knowledge recorded yet.", "");
  }

  if (document.errors.length) {
    lines.push("## Known errors and fixes", "");
    for (const entry of document.errors) {
      lines.push(`### ${entry.error}`, "");
      lines.push(`- Confidence: ${entry.confidence}`);
      lines.push(`- Last validated: ${formatDate(entry.lastValidatedAt)}`);
      lines.push(`- Fix: ${entry.solution}`);
      lines.push("");
    }
  }

  if (document.failedProcedures.length) {
    lines.push("## Procedures that failed before", "");
    lines.push("> Do not repeat these without new evidence or a changed interface.", "");
    for (const entry of document.failedProcedures) {
      lines.push(`- ${entry.description}`);
      if (entry.reason) lines.push(`  - Reason: ${entry.reason}`);
      lines.push(`  - Failed ${entry.occurrences}x; last at ${formatDate(entry.lastFailedAt)}`);
    }
    lines.push("");
  }

  if (superseded.length) {
    lines.push("## Historical procedures (superseded)", "");
    for (const procedure of superseded) {
      lines.push(`- **${procedure.title}** — ${procedure.steps.join(" → ")}`);
      if (procedure.supersededAt) lines.push(`  - Superseded at: ${formatDate(procedure.supersededAt)}`);
    }
    lines.push("");
  }

  if (document.revisions.length) {
    lines.push("## Recent updates", "");
    for (const revision of document.revisions.slice(-10).reverse()) {
      lines.push(`- ${formatDate(revision.at)} — ${revision.summary}`);
    }
    lines.push("");
  }

  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

/**
 * Rendering injected into the agent's context after the skill loads. Bounded
 * because skill output is part of every later request in the session.
 */
export function renderSkillMemoryForAgent(
  document: SkillMemoryDocument,
  options: { maxChars?: number } = {},
): string {
  const maxChars = options.maxChars ?? 14_000;
  const active = document.procedures.filter((procedure) => procedure.status === "active");
  const confirmed = active.filter((procedure) => procedure.confidence === "confirmed");
  const provisional = active.filter((procedure) => procedure.confidence === "provisional");
  const ordered = [...confirmed, ...provisional];

  const lines: string[] = [
    `## Operational memory for skill "${document.skill}"`,
    "",
    `Source: \`.rocket/${SKILL_MEMORY_DIRNAME}/${document.skill}/memory.json\``,
    `Last updated: ${formatDate(document.updatedAt)}`,
  ];
  if (document.system) lines.push(`System / site: ${document.system}`);
  if (document.skillSource?.sha256) {
    lines.push(`Skill instructions fingerprint: ${document.skillSource.sha256.slice(0, 12)}`);
  }
  lines.push("");

  let included = 0;
  for (const procedure of ordered) {
    const block = [
      `### ${procedure.title} (${procedure.confidence})`,
      ...(procedure.system ? [`- System: ${procedure.system}`] : []),
      ...(procedure.urls.length ? [`- URLs: ${procedure.urls.join(", ")}`] : []),
      ...(procedure.navigation.length ? [`- Navigation: ${procedure.navigation.join(" | ")}`] : []),
      ...(Object.keys(procedure.selectors).length
        ? [`- Selectors: ${Object.entries(procedure.selectors).map(([key, value]) => `\`${key}\` = \`${value}\``).join(", ")}`]
        : []),
      `- Last validated: ${formatDate(procedure.lastValidatedAt)}`,
      "- Steps:",
      ...procedure.steps.map((step, index) => `  ${index + 1}. ${step}`),
      ...(procedure.notes ? [`- Notes: ${procedure.notes}`] : []),
      "",
    ].join("\n");
    if (lines.join("\n").length + block.length > maxChars) {
      lines.push(
        `_${ordered.length - included} more procedure(s) are stored in memory. ` +
        "Call `skill_memory_read` for the full set._",
        "",
      );
      break;
    }
    lines.push(block);
    included += 1;
  }

  if (ordered.length === 0) {
    lines.push("No operational procedures have been recorded yet.", "");
  }

  if (document.errors.length) {
    lines.push("### Known errors and fixes", "");
    for (const entry of document.errors.slice(-6)) {
      lines.push(`- ${entry.error} → ${entry.solution} (${entry.confidence})`);
    }
    lines.push("");
  }

  if (document.failedProcedures.length) {
    lines.push("### Do not repeat without new evidence", "");
    for (const entry of document.failedProcedures.slice(-6)) {
      lines.push(`- ${entry.description}${entry.reason ? ` — ${entry.reason}` : ""}`);
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

/**
 * Apply a validated, agent-proposed update. The manager owns validation,
 * locking, conflict rules, atomic writes and history; the agent only proposes.
 */
export async function applySkillMemoryUpdate(
  workspaceRoot: string,
  skillName: string,
  input: SkillMemoryUpdateInput,
  options: ApplySkillMemoryUpdateOptions = {},
): Promise<SkillMemoryWriteResult> {
  const root = await findSkillMemoryWorkspaceRoot(workspaceRoot);
  const resolvedSkillDir = options.skillDir ?? await resolveSkillDirByName(root, skillName) ?? undefined;
  const skill = canonicalSkillMemoryKey(skillName, resolvedSkillDir);
  const config = await readSkillMemoryConfig(root, skill, resolvedSkillDir);
  if (!config.enabled) {
    throw new SkillMemoryError(
      "Skill memory is disabled for this workspace or skill. Do not record operational knowledge now.",
      "skill_memory_disabled",
    );
  }
  if (!config.automaticUpdates && !options.allowWhenAutomaticUpdatesDisabled) {
    throw new SkillMemoryError(
      "Automatic skill memory updates are disabled for this skill. The existing memory stays read-only.",
      "skill_memory_updates_disabled",
    );
  }

  const dir = join(skillMemoryRoot(root), skill);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const forwardSource = options.source ?? "agent";

  // Validate the whole payload before taking the lock so a bad proposal never
  // touches the active memory.
  const procedureInputs = Array.isArray(input.procedures) ? input.procedures.slice(0, MAX_PROCEDURES) : [];
  const errorInputs = Array.isArray(input.errors) ? input.errors.slice(0, MAX_ERRORS) : [];
  const failedInputs = Array.isArray(input.failedProcedures) ? input.failedProcedures.slice(0, MAX_FAILED) : [];
  const incomingProcedures = procedureInputs.map((entry, index) => {
    const normalized = normalizeProcedureInput(entry, index, now);
    normalized.source = normalizeSource(entry.source, forwardSource);
    return normalized;
  });
  const incomingErrors = errorInputs.map((entry, index) => {
    const normalized = normalizeErrorInput(entry, index, now);
    normalized.source = normalizeSource(entry.source, forwardSource);
    return normalized;
  });
  const incomingFailed = failedInputs.map((entry, index) => {
    const normalized = normalizeFailedInput(entry, index, now);
    normalized.source = normalizeSource(entry.source, forwardSource);
    return normalized;
  });
  const supersedeRefs = asTextList(input.supersede, 100, 500);
  const validateRefs = asTextList(input.validate, 100, 500);

  return withMemoryLock(dir, async () => {
    const loaded = await loadDocument(dir, skill, nowIso);
    const previous = loaded.document;
    // Work on a clone so the pre-update snapshot written to history reflects
    // exactly what was stored before this change, even if a later step throws.
    const document = previous ? structuredClone(previous) : createDocument(skill, now);
    const changes: string[] = [];
    const warnings: string[] = [...(loaded.warning ? [loaded.warning] : [])];

    const system = asText(input.system, 500);
    if (system && system !== document.system) {
      document.system = system;
      changes.push(`system set to "${system}"`);
    }

    for (const incoming of incomingProcedures) {
      const existing = findByRef(document, incoming.id) ?? findByRef(document, incoming.title);
      if (existing) {
        const before = existing.steps.join(" → ");
        mergeProcedure(existing, incoming, nowIso, warnings);
        if (existing.steps.join(" → ") !== before || incoming.confidence === "confirmed") {
          changes.push(`procedure "${existing.title}" updated (${incoming.confidence})`);
        }
      } else {
        if (document.procedures.length >= MAX_PROCEDURES) {
          throw new SkillMemoryError(
            `Skill memory already has ${MAX_PROCEDURES} procedures. Mark obsolete ones with "supersede" instead of adding more.`,
            "skill_memory_full",
          );
        }
        incoming.id = safeId(incoming.id, slugify(incoming.title));
        while (document.procedures.some((procedure) => procedure.id === incoming.id)) {
          incoming.id = `${incoming.id}-2`;
        }
        document.procedures.push(incoming);
        changes.push(`procedure "${incoming.title}" recorded (${incoming.confidence})`);
      }
    }

    for (const incoming of incomingErrors) {
      const existing = document.errors.find((entry) => entry.id === incoming.id)
        ?? document.errors.find((entry) => entry.error.toLowerCase() === incoming.error.toLowerCase());
      if (existing) {
        if (existing.confidence === "confirmed" && incoming.confidence === "provisional") {
          warnings.push(`Kept the confirmed solution for known error "${existing.error}".`);
          continue;
        }
        existing.solution = incoming.solution;
        existing.confidence = existing.confidence === "confirmed" ? "confirmed" : incoming.confidence;
        if (existing.confidence === "confirmed") existing.lastValidatedAt = nowIso;
        changes.push(`known error "${existing.error}" updated`);
      } else {
        document.errors.push(incoming);
        changes.push(`known error "${incoming.error}" recorded`);
      }
    }

    for (const incoming of incomingFailed) {
      const existing = document.failedProcedures.find((entry) =>
        entry.description.toLowerCase() === incoming.description.toLowerCase()
      );
      if (existing) {
        existing.occurrences += 1;
        existing.lastFailedAt = nowIso;
        if (incoming.reason) existing.reason = incoming.reason;
        changes.push(`failed procedure "${incoming.description}" recorded again (${existing.occurrences}x)`);
      } else {
        document.failedProcedures.push(incoming);
        changes.push(`failed procedure "${incoming.description}" recorded`);
      }
    }

    for (const ref of supersedeRefs) {
      const procedure = findByRef(document, ref);
      if (!procedure) {
        warnings.push(`Could not find procedure "${ref}" to mark obsolete.`);
        continue;
      }
      if (procedure.status !== "superseded") {
        procedure.status = "superseded";
        procedure.supersededAt = nowIso;
        changes.push(`procedure "${procedure.title}" marked obsolete`);
      }
    }

    for (const ref of validateRefs) {
      const procedure = findByRef(document, ref);
      if (!procedure) {
        warnings.push(`Could not find procedure "${ref}" to validate.`);
        continue;
      }
      procedure.confidence = "confirmed";
      procedure.lastValidatedAt = nowIso;
      procedure.status = "active";
      delete procedure.supersededAt;
      changes.push(`procedure "${procedure.title}" validated`);
    }

    const note = asText(input.note, 2_000);
    if (note) changes.push(note);

    // A failed run must never destroy existing knowledge: no change means no write.
    if (changes.length === 0) {
      return {
        ok: true,
        changed: false,
        skill,
        updatedAt: document.updatedAt,
        changes: [],
        warnings,
        memoryPath: join(dir, "memory.json"),
        operationalPath: join(dir, "operational.md"),
      };
    }

    const source = await resolveSkillSource(root, skill, resolvedSkillDir);
    document.skillSource = {
      ...(document.skillSource ?? {}),
      ...source,
    };
    document.updatedAt = nowIso;
    const reason = asText(input.reason, 500) || "agent update";
    const summary = changes.join("; ").slice(0, 2_000);
    document.revisions.push({
      at: nowIso,
      source: forwardSource,
      reason,
      summary,
    });
    if (document.revisions.length > MAX_REVISIONS) {
      document.revisions = document.revisions.slice(-MAX_REVISIONS);
    }

    let historyPath: string | undefined;
    if (config.preserveHistory) {
      // A corrupt memory.json is preserved verbatim before the repair so the
      // user can still recover anything the parser could not read.
      if (loaded.warning && loaded.rawJson) {
        await writeInvalidMemorySnapshot(dir, loaded.rawJson, now);
      }
      historyPath = await writeHistorySnapshot(
        dir,
        previous,
        document,
        now,
        reason,
        summary,
      );
    }

    // memory.json is authoritative; operational.md is the readable rendering.
    await atomicWriteJson(join(dir, "memory.json"), document);
    await atomicWriteText(join(dir, "operational.md"), renderSkillMemoryMarkdown(document));

    return {
      ok: true,
      changed: true,
      skill,
      updatedAt: nowIso,
      changes,
      warnings,
      memoryPath: join(dir, "memory.json"),
      operationalPath: join(dir, "operational.md"),
      ...(historyPath ? { historyPath } : {}),
    };
  });
}

export async function readSkillMemoryHistory(
  workspaceRoot: string,
  skillName: string,
  skillDir?: string,
): Promise<string[]> {
  const root = await findSkillMemoryWorkspaceRoot(workspaceRoot);
  const dir = join(skillMemoryRoot(root), canonicalSkillMemoryKey(skillName, skillDir), "history");
  try {
    return (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
}
