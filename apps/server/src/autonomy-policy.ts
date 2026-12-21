/**
 * Autonomy policy: how Rocket behaves when the engine asks for permission.
 *
 * Two concepts stay separate:
 *  - Permission Policy (which operations the engine already allows/asks/denies)
 *    is owned by OpenCode and the existing OpenWork permission configuration.
 *  - Autonomy Policy (this module) only decides what to do with an *ask*.
 *
 * The policy can therefore never broaden a `deny`: the plugin leaves any
 * engine decision other than `ask` untouched.
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const AUTONOMY_MODES = ["supervised", "semi", "fully"] as const;
export type AutonomyMode = (typeof AUTONOMY_MODES)[number];

export const AUTONOMY_OPERATIONS = [
  "read",
  "write",
  "web",
  "browser",
  "shell",
  "external_directory",
  "question",
] as const;
export type AutonomyOperation = (typeof AUTONOMY_OPERATIONS)[number] | string;

export const AUTONOMY_ARTIFACT_TYPES = [
  "pdf",
  "docx",
  "xlsx",
  "pptx",
  "csv",
  "html",
  "json",
  "image",
  "text",
  "any",
] as const;
export type AutonomyArtifactType = (typeof AUTONOMY_ARTIFACT_TYPES)[number] | string;

export type UnauthorizedBehavior = "ask" | "block" | "fail-task";

export interface AutonomyPolicy {
  version: 1;
  mode: AutonomyMode;
  /** Operations that may run without an interactive prompt when the engine asks. */
  operations: AutonomyOperation[];
  /** Directories where writes/reads are pre-authorized. */
  allowedDirectories: string[];
  /** Artifact extensions/types accepted inside allowedDirectories. */
  artifactTypes: AutonomyArtifactType[];
  /** What to do with an operation the policy does not authorize. */
  onUnauthorized: UnauthorizedBehavior;
  /** Allow the engine's question tool. Off by default in autonomous runs. */
  allowQuestions: boolean;
  /**
   * Shell command patterns. Defaults come from
   * ROCKET_AUTONOMY_ALLOWED_COMMANDS (legacy: OPENWORK_AUTONOMY_ALLOWED_COMMANDS)
   * or the built-in read-only/doc tool set.
   */
  allowedCommands: string[];
  maxAttempts: number;
  maxConcurrency: number;
  /** Runtime-only metadata attached to a per-session policy file. */
  executionId?: string;
  taskId?: string;
  createdAt: number;
  expiresAt?: number;
}

export type AutonomyPolicyInput = Partial<Omit<AutonomyPolicy, "version" | "createdAt">> & {
  version?: number;
  createdAt?: number;
};

export interface AutonomyConfig {
  version: 1;
  defaultMode: AutonomyMode;
  operations: AutonomyOperation[];
  allowedDirectories: string[];
  artifactTypes: AutonomyArtifactType[];
  onUnauthorized: UnauthorizedBehavior;
  allowQuestions: boolean;
  allowedCommands: string[];
  maxAttempts: number;
  maxConcurrency: number;
  /** Days to keep finished execution folders. 0 disables cleanup. */
  retentionDays: number;
}

export interface PermissionLike {
  type: string;
  pattern?: string | Array<string>;
  title?: string;
  metadata?: Record<string, unknown>;
}

export type AutonomyDecisionAction = "allow" | "ask" | "deny";

export interface AutonomyDecision {
  action: AutonomyDecisionAction;
  operation: string;
  reason: string;
  paths: string[];
}

const MAX_ATTEMPTS = 5;
const MAX_CONCURRENCY = 4;
const HOME = homedir();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

export function isAutonomyMode(value: unknown): value is AutonomyMode {
  return value === "supervised" || value === "semi" || value === "fully";
}

export function expandHomePath(value: string): string {
  if (value === "~") return HOME;
  if (value.startsWith("~/")) return join(HOME, value.slice(2));
  if (value.startsWith("$HOME/")) return join(HOME, value.slice(6));
  if (value === "$HOME") return HOME;
  return value;
}

/** Paths that would make a policy equivalent to unrestricted filesystem access. */
function isDangerouslyBroadDirectory(value: string): boolean {
  const normalized = resolve(value);
  if (normalized === resolve("/")) return true;
  if (process.platform === "win32" && /^[A-Za-z]:\\?$/.test(normalized)) return true;
  return normalized === resolve(HOME);
}

export function normalizeDirectoryList(
  value: unknown,
  workspaceRoot: string,
): string[] {
  const raw = Array.isArray(value) ? value : [];
  const result: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const expanded = expandHomePath(trimmed);
    const absolute = isAbsolute(expanded) ? resolve(expanded) : resolve(workspaceRoot, expanded);
    if (isDangerouslyBroadDirectory(absolute)) continue;
    result.push(absolute);
  }
  return unique(result);
}

function normalizeStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? unique(value.flatMap((entry) => (typeof entry === "string" && entry.trim() ? [entry.trim()] : [])))
    : [];
}

function normalizeArtifactTypes(value: unknown): string[] {
  return normalizeStringList(value).map((entry) => entry.toLowerCase());
}

function normalizeAttempts(value: unknown, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(MAX_ATTEMPTS, Math.max(1, Math.trunc(numeric)));
}

function normalizeConcurrency(value: unknown, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(MAX_CONCURRENCY, Math.max(1, Math.trunc(numeric)));
}

function normalizeUnauthorized(value: unknown, fallback: UnauthorizedBehavior): UnauthorizedBehavior {
  return value === "ask" || value === "block" || value === "fail-task" ? value : fallback;
}

export const AUTONOMY_ALLOWED_COMMANDS_ENV = "ROCKET_AUTONOMY_ALLOWED_COMMANDS";
/** Legacy name kept readable for environments configured before the rename. */
export const LEGACY_AUTONOMY_ALLOWED_COMMANDS_ENV = "OPENWORK_AUTONOMY_ALLOWED_COMMANDS";

const DEFAULT_ALLOWED_COMMANDS = [
  "pwd",
  "ls",
  "ls *",
  "cat *",
  "head *",
  "tail *",
  "wc *",
  "stat *",
  "file *",
  "which *",
  "du *",
  "df *",
  "grep *",
  "diff *",
  "pdftotext *",
  "pdfinfo *",
];

export function defaultAutonomyAllowedCommands(): string[] {
  const configured = process.env[AUTONOMY_ALLOWED_COMMANDS_ENV]?.trim()
    || process.env[LEGACY_AUTONOMY_ALLOWED_COMMANDS_ENV]?.trim();
  if (configured) {
    return unique(
      configured
        .split(/\r?\n|,|;/)
        .map((entry) => entry.trim())
        .filter(Boolean),
    );
  }
  return [...DEFAULT_ALLOWED_COMMANDS];
}

export function defaultAutonomyConfig(): AutonomyConfig {
  return {
    version: 1,
    defaultMode: "supervised",
    operations: ["read", "write", "web", "browser", "question"],
    allowedDirectories: [],
    artifactTypes: ["pdf", "docx", "xlsx", "pptx", "csv", "html", "json", "image", "text"],
    onUnauthorized: "ask",
    allowQuestions: false,
    allowedCommands: defaultAutonomyAllowedCommands(),
    maxAttempts: 2,
    maxConcurrency: 1,
    retentionDays: 30,
  };
}

export function normalizeAutonomyConfig(
  input: unknown,
  workspaceRoot: string,
  fallback: AutonomyConfig = defaultAutonomyConfig(),
): AutonomyConfig {
  const value = isRecord(input) ? input : {};
  const mode = isAutonomyMode(value.defaultMode) ? value.defaultMode : fallback.defaultMode;
  const allowedDirectories = value.allowedDirectories === undefined
    ? (fallback.allowedDirectories.length ? fallback.allowedDirectories : [resolve(workspaceRoot)])
    : normalizeDirectoryList(value.allowedDirectories, workspaceRoot);
  const onUnauthorized = normalizeUnauthorized(
    value.onUnauthorized,
    mode === "fully" ? "block" : fallback.onUnauthorized,
  );
  const retention = typeof value.retentionDays === "number" ? Math.trunc(value.retentionDays) : fallback.retentionDays;
  return {
    version: 1,
    defaultMode: mode,
    operations: value.operations === undefined
      ? fallback.operations
      : normalizeStringList(value.operations),
    allowedDirectories,
    artifactTypes: value.artifactTypes === undefined
      ? fallback.artifactTypes
      : normalizeArtifactTypes(value.artifactTypes),
    onUnauthorized,
    allowQuestions: value.allowQuestions === undefined ? fallback.allowQuestions : value.allowQuestions === true,
    allowedCommands: (() => {
      const configured = value.allowedCommands === undefined
        ? fallback.allowedCommands
        : normalizeStringList(value.allowedCommands);
      return configured.length ? configured : defaultAutonomyAllowedCommands();
    })(),
    maxAttempts: normalizeAttempts(value.maxAttempts, fallback.maxAttempts),
    maxConcurrency: normalizeConcurrency(value.maxConcurrency, fallback.maxConcurrency),
    retentionDays: Math.min(3650, Math.max(0, retention)),
  };
}

export function defaultAutonomyPolicy(
  mode: AutonomyMode,
  workspaceRoot: string,
  overrides: AutonomyPolicyInput = {},
): AutonomyPolicy {
  if (mode === "supervised") {
    return normalizeAutonomyPolicy(overrides, workspaceRoot, {
      version: 1,
      mode,
      operations: [],
      allowedDirectories: [resolve(workspaceRoot)],
      artifactTypes: [],
      onUnauthorized: "ask",
      allowQuestions: true,
      allowedCommands: [],
      maxAttempts: 1,
      maxConcurrency: 1,
      createdAt: Date.now(),
    });
  }
  return normalizeAutonomyPolicy(overrides, workspaceRoot, {
    version: 1,
    mode,
    operations: ["read", "write", "web", "browser", "question"],
    allowedDirectories: unique([resolve(workspaceRoot), ...autonomyInternalDirectories()]),
    artifactTypes: ["pdf", "docx", "xlsx", "pptx", "csv", "html", "json", "image", "text"],
    onUnauthorized: mode === "fully" ? "block" : "ask",
    allowQuestions: overrides.allowQuestions ?? (overrides.operations ?? []).includes("question"),
    allowedCommands: [],
    maxAttempts: 2,
    maxConcurrency: 1,
    createdAt: Date.now(),
  });
}

/** Build a per-session policy from the workspace defaults. */
export function autonomyPolicyFromConfig(
  config: AutonomyConfig,
  mode: AutonomyMode,
  workspaceRoot: string,
  overrides: AutonomyPolicyInput = {},
): AutonomyPolicy {
  return defaultAutonomyPolicy(mode, workspaceRoot, {
    operations: config.operations,
    allowedDirectories: unique([
      resolve(workspaceRoot),
      ...config.allowedDirectories,
      ...autonomyInternalDirectories(),
    ]),
    artifactTypes: config.artifactTypes,
    onUnauthorized: mode === "fully" ? "block" : "ask",
    allowQuestions: config.operations.includes("question"),
    allowedCommands: config.allowedCommands,
    maxAttempts: config.maxAttempts,
    maxConcurrency: config.maxConcurrency,
    ...overrides,
  });
}

export function normalizeAutonomyPolicy(
  input: unknown,
  workspaceRoot: string,
  fallback: AutonomyPolicy,
): AutonomyPolicy {
  const value = isRecord(input) ? input : {};
  const mode = isAutonomyMode(value.mode) ? value.mode : fallback.mode;
  // OS scratch space is authorized for every session, including policies that
  // were written before this rule existed. It is added on read as well as on
  // creation, so a restart is enough for an older policy to gain it.
  const allowedDirectories = unique([
    ...(value.allowedDirectories === undefined
      ? fallback.allowedDirectories
      : normalizeDirectoryList(value.allowedDirectories, workspaceRoot)),
    ...autonomyTempDirectories(),
  ]);
  const onUnauthorized = normalizeUnauthorized(
    value.onUnauthorized,
    mode === "fully" ? "block" : fallback.onUnauthorized,
  );
  const expiresAt = typeof value.expiresAt === "number" && Number.isFinite(value.expiresAt)
    ? value.expiresAt
    : fallback.expiresAt;
  return {
    version: 1,
    mode,
    operations: value.operations === undefined ? fallback.operations : normalizeStringList(value.operations),
    allowedDirectories,
    artifactTypes: value.artifactTypes === undefined ? fallback.artifactTypes : normalizeArtifactTypes(value.artifactTypes),
    onUnauthorized,
    allowQuestions: value.allowQuestions === undefined ? fallback.allowQuestions : value.allowQuestions === true,
    allowedCommands: value.allowedCommands === undefined
      ? fallback.allowedCommands
      : normalizeStringList(value.allowedCommands),
    maxAttempts: normalizeAttempts(value.maxAttempts, fallback.maxAttempts),
    maxConcurrency: normalizeConcurrency(value.maxConcurrency, fallback.maxConcurrency),
    ...(typeof value.executionId === "string" && value.executionId.trim() ? { executionId: value.executionId.trim() } : fallback.executionId ? { executionId: fallback.executionId } : {}),
    ...(typeof value.taskId === "string" && value.taskId.trim() ? { taskId: value.taskId.trim() } : fallback.taskId ? { taskId: fallback.taskId } : {}),
    createdAt: typeof value.createdAt === "number" ? value.createdAt : fallback.createdAt,
    ...(expiresAt ? { expiresAt } : {}),
  };
}

export function isPathInside(root: string, candidate: string): boolean {
  const base = resolve(expandHomePath(root));
  const target = resolve(expandHomePath(candidate));
  const rel = relative(base, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function resolvePolicyPath(workspaceRoot: string, candidate: string): string {
  const expanded = expandHomePath(candidate);
  return isAbsolute(expanded) ? resolve(expanded) : resolve(workspaceRoot, expanded);
}

export function artifactTypeFromPath(path: string): string {
  const extension = extname(path).toLowerCase().replace(/^\./, "");
  switch (extension) {
    case "pdf": return "pdf";
    case "docx": case "doc": case "odt": return "docx";
    case "xlsx": case "xls": case "ods": return "xlsx";
    case "pptx": case "ppt": case "odp": return "pptx";
    case "csv": return "csv";
    case "html": case "htm": return "html";
    case "json": return "json";
    case "png": case "jpg": case "jpeg": case "gif": case "webp": case "bmp": case "svg": case "tif": case "tiff": return "image";
    case "md": case "markdown": case "txt": case "text": case "log": return "text";
    default: return extension || "any";
  }
}

export function artifactTypeAllowed(policy: Pick<AutonomyPolicy, "artifactTypes">, path: string): boolean {
  if (policy.artifactTypes.includes("any")) return true;
  return policy.artifactTypes.includes(artifactTypeFromPath(path));
}

export function operationForPermission(type: string): string {
  const normalized = type.trim().toLowerCase();
  if (normalized === "external_directory"
    || normalized === "external-directory"
    || normalized.endsWith(".external_directory")
    || normalized.endsWith(".external.directory")) {
    return "external_directory";
  }
  switch (normalized) {
    case "bash":
    case "shell":
    case "shell_command":
    case "command":
      return "shell";
    case "edit":
    case "write":
    case "apply_patch":
    case "apply-patch":
    case "file.write":
    case "file.edit":
    case "file.edit.write":
      return "write";
    case "read":
    case "file.read":
    case "file.read.read":
      return "read";
    case "webfetch":
    case "web_fetch":
    case "fetch":
    case "web":
      return "web";
    case "browser":
    case "browser_tool":
    case "web_search":
      return "browser";
    case "question":
      return "question";
    default:
      return normalized;
  }
}

/**
 * Extract candidate filesystem paths from the metadata the engine attaches to
 * a permission request. Only known risk-bearing keys are read, so unrelated
 * metadata (prompts, command output) never becomes a path.
 */
export function permissionPaths(permission: PermissionLike): string[] {
  const paths: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!trimmed) return;
    paths.push(trimmed);
  };
  const metadata = permission.metadata ?? {};
  for (const key of ["filepath", "filePath", "path", "file", "target", "directory", "cwd"]) {
    push(metadata[key]);
  }
  for (const key of ["directories", "patterns", "resources"]) {
    const value = metadata[key];
    if (!Array.isArray(value)) continue;
    for (const entry of value) push(entry);
  }
  const files = metadata.files;
  if (Array.isArray(files)) {
    for (const entry of files) {
      if (!isRecord(entry)) continue;
      for (const key of ["filepath", "filePath", "path", "relativePath", "file"]) push(entry[key]);
    }
  }
  const patterns = Array.isArray(permission.pattern) ? permission.pattern : permission.pattern ? [permission.pattern] : [];
  for (const pattern of patterns) {
    if (typeof pattern !== "string") continue;
    if (isAbsolute(expandHomePath(pattern)) || pattern.startsWith("~") || pattern.startsWith("$HOME")) push(pattern);
  }
  return unique(paths);
}

const SHELL_CONTROL_CHARS = /[;&|<>`$\n\r()]/;

function matchesCommandPattern(command: string, patterns: string[]): boolean {
  if (patterns.length === 0) return false;
  return patterns.some((pattern) => {
    if (pattern.includes("*")) {
      const escaped = pattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, "\u0000")
        // A single `*` does not cross shell control operators, so patterns
        // such as `cat *` cannot be turned into `cat file; rm ...`.
        .replace(/\*/g, "[^;&|<>`$\n\r()]*")
        .replace(/\u0000/g, ".*");
      return new RegExp(`^${escaped}$`, process.platform === "win32" ? "si" : "s").test(command);
    }
    if (SHELL_CONTROL_CHARS.test(pattern)) return command === pattern;
    if (SHELL_CONTROL_CHARS.test(command)) return false;
    return command === pattern || command.startsWith(`${pattern} `);
  });
}

function unauthorizedDecision(
  policy: AutonomyPolicy,
  operation: string,
  reason: string,
  paths: string[],
): AutonomyDecision {
  const action: AutonomyDecisionAction = policy.onUnauthorized === "ask" ? "ask" : "deny";
  return { action, operation, reason, paths };
}

export function evaluateAutonomyPermission(
  policy: AutonomyPolicy,
  permission: PermissionLike,
  workspaceRoot: string,
): AutonomyDecision {
  if (policy.mode === "supervised") {
    return { action: "ask", operation: operationForPermission(permission.type), reason: "supervised mode", paths: permissionPaths(permission) };
  }
  if (policy.expiresAt !== undefined && Date.now() > policy.expiresAt) {
    return unauthorizedDecision(policy, operationForPermission(permission.type), "autonomy policy expired", permissionPaths(permission));
  }

  const operation = operationForPermission(permission.type);
  const paths = permissionPaths(permission).map((path) => resolvePolicyPath(workspaceRoot, path));
  const allowedOperation = policy.operations.includes(operation)
    // A write/read already constrained to allowedDirectories also satisfies the
    // engine's external_directory prompt for files inside those directories.
    || (operation === "external_directory" && (policy.operations.includes("write") || policy.operations.includes("read")));

  if (operation === "question") {
    if (policy.allowQuestions) return { action: "allow", operation, reason: "questions are authorized", paths };
    return unauthorizedDecision(policy, operation, "autonomous executions do not answer interactive questions", paths);
  }

  if (operation === "write" || operation === "external_directory") {
    if (paths.length === 0) {
      return unauthorizedDecision(policy, operation, "no target path could be verified", paths);
    }
    for (const path of paths) {
      if (!policy.allowedDirectories.some((root) => isPathInside(root, path))) {
        return unauthorizedDecision(policy, operation, `target is outside allowed directories: ${path}`, paths);
      }
      if (operation === "write" && !artifactTypeAllowed(policy, path)) {
        return unauthorizedDecision(policy, operation, `artifact type is not authorized: ${path}`, paths);
      }
    }
    if (!allowedOperation) {
      return unauthorizedDecision(policy, operation, `operation "${operation}" is not authorized`, paths);
    }
    return { action: "allow", operation, reason: "target is inside an authorized directory", paths };
  }

  if (operation === "shell") {
    if (!allowedOperation) return unauthorizedDecision(policy, operation, "shell is not authorized", paths);
    const command = typeof permission.metadata?.command === "string" ? permission.metadata.command.trim() : "";
    if (command && !matchesCommandPattern(command, policy.allowedCommands)) {
      return unauthorizedDecision(policy, operation, "shell command does not match an authorized pattern", paths);
    }
    return { action: "allow", operation, reason: "shell is authorized", paths };
  }

  if (operation === "read" || operation === "web" || operation === "browser") {
    if (!allowedOperation) return unauthorizedDecision(policy, operation, `operation "${operation}" is not authorized`, paths);
    if (paths.length > 0 && !paths.every((path) => policy.allowedDirectories.some((root) => isPathInside(root, path)))) {
      return unauthorizedDecision(policy, operation, "path is outside allowed directories", paths);
    }
    return { action: "allow", operation, reason: `${operation} is authorized`, paths };
  }

  if (allowedOperation) {
    return { action: "allow", operation, reason: `operation "${operation}" is authorized`, paths };
  }
  return unauthorizedDecision(policy, operation, `operation "${operation}" is not authorized`, paths);
}

// ---------------------------------------------------------------------------
// Per-session policy files
// ---------------------------------------------------------------------------

export const AUTONOMY_STORAGE_DIR = join(".opencode", "autonomous-executions");
export const AUTONOMY_POLICIES_DIR = join(AUTONOMY_STORAGE_DIR, "policies");

function envValue(key: string): string {
  return process.env[key]?.trim() ?? "";
}

function openworkConfigRoot(): string {
  const override = envValue("OPENWORK_SERVER_CONFIG");
  if (override) return dirname(resolve(override));
  if (process.platform === "win32") {
    const appData = envValue("APPDATA") || join(homedir(), "AppData", "Roaming");
    return join(appData, "openwork");
  }
  return join(envValue("XDG_CONFIG_HOME") || join(homedir(), ".config"), "openwork");
}

function opencodeConfigRoot(): string {
  const override = envValue("OPENCODE_CONFIG_DIR");
  if (override) return resolve(override);
  return join(envValue("XDG_CONFIG_HOME") || join(homedir(), ".config"), "opencode");
}

/**
 * Directories owned by Rocket/OpenCode. Templates, skills, apps and MCP
 * configuration are product assets, not user "external folders".
 */
export function autonomyInternalDirectories(): string[] {
  const home = homedir();
  return unique([
    openworkConfigRoot(),
    opencodeConfigRoot(),
    join(home, ".config", "opencode"),
    join(home, ".claude"),
    join(home, ".agents"),
    join(home, ".agent"),
    join(home, ".local", "share", "opencode"),
    join(home, ".openwork", "openwork-server"),
  ].map((entry) => resolve(entry)));
}

/**
 * OS temporary directory every session may use without a prompt. Scripts and
 * tools commonly write to `/tmp` on macOS and Linux; Windows has no `/tmp`, so
 * its user temporary directory is used instead. `/tmp` is a symbolic link on
 * macOS, so the resolved spelling is kept as well.
 *
 * Only the shared temporary root is authorized, not the whole per-user macOS
 * temp tree (`/var/folders/...`), which also holds application state.
 */
export function autonomyTempDirectories(): string[] {
  const candidates = process.platform === "win32" ? [tmpdir()] : ["/tmp"];
  const result: string[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    const resolved = resolve(candidate.trim());
    if (isDangerouslyBroadDirectory(resolved)) continue;
    result.push(resolved);
    try {
      result.push(resolve(realpathSync(resolved)));
    } catch {
      // The temporary directory may not exist yet in a minimal profile.
    }
  }
  return unique(result.filter((entry) => !isDangerouslyBroadDirectory(entry)));
}

export function autonomyGlobalPoliciesDir(): string {
  const override = envValue("OPENWORK_AUTONOMY_GLOBAL_DIR");
  return override ? resolve(override) : join(openworkConfigRoot(), "autonomy", "policies");
}

export function globalAutonomySessionPolicyPath(sessionId: string): string {
  return join(autonomyGlobalPoliciesDir(), `${sanitizeId(sessionId)}.json`);
}

export function autonomyStoragePath(workspaceRoot: string): string {
  return join(workspaceRoot, AUTONOMY_STORAGE_DIR);
}

export function autonomyConfigPath(workspaceRoot: string): string {
  return join(autonomyStoragePath(workspaceRoot), "config.json");
}

export function autonomyExecutionDir(workspaceRoot: string, executionId: string): string {
  return join(autonomyStoragePath(workspaceRoot), sanitizeId(executionId));
}

export function autonomyJournalPath(workspaceRoot: string, executionId: string): string {
  return join(autonomyExecutionDir(workspaceRoot, executionId), "journal.jsonl");
}

export function autonomySessionPolicyPath(workspaceRoot: string, sessionId: string): string {
  return join(workspaceRoot, AUTONOMY_POLICIES_DIR, `${sanitizeId(sessionId)}.json`);
}

export function sanitizeId(value: string): string {
  const cleaned = value.trim().replace(/[^A-Za-z0-9._-]/g, "_");
  if (cleaned && cleaned.length <= 120) return cleaned;
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(tmp, path);
}

/**
 * Pick the recommended answer for every question. The question tool presents
 * the recommended option first, so autonomous runs use that label.
 */
export function autoQuestionAnswers(questions: unknown): string[][] {
  if (!Array.isArray(questions)) return [];
  return questions.flatMap((question) => {
    if (!isRecord(question) || !Array.isArray(question.options)) return [];
    const first = question.options.find((option) => isRecord(option) && typeof option.label === "string" && option.label.trim());
    if (!isRecord(first) || typeof first.label !== "string") return [];
    return [[first.label.trim()]];
  });
}

export async function writeAutonomySessionPolicy(
  workspaceRoot: string,
  sessionId: string,
  policy: AutonomyPolicy,
  options: { global?: boolean } = {},
): Promise<string> {
  const path = autonomySessionPolicyPath(workspaceRoot, sessionId);
  const payload = {
    ...policy,
    expiresAt: policy.expiresAt ?? Date.now() + 24 * 60 * 60 * 1000,
  };
  await writeJsonAtomic(path, payload);
  if (options.global) {
    await writeJsonAtomic(globalAutonomySessionPolicyPath(sessionId), payload);
  }
  return path;
}

export async function removeAutonomySessionPolicy(workspaceRoot: string, sessionId: string): Promise<void> {
  await Promise.all([
    rm(autonomySessionPolicyPath(workspaceRoot, sessionId), { force: true }),
    rm(globalAutonomySessionPolicyPath(sessionId), { force: true }),
  ]);
}

export async function readAutonomySessionPolicy(
  workspaceRoot: string,
  sessionId: string,
): Promise<AutonomyPolicy | null> {
  let workspacePolicy: AutonomyPolicy | null = null;
  let directory = resolve(workspaceRoot);
  for (let depth = 0; depth < 6; depth += 1) {
    const path = autonomySessionPolicyPath(directory, sessionId);
    try {
      const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
      if (!isRecord(parsed)) break;
      const policy = normalizeAutonomyPolicy(parsed, directory, defaultAutonomyPolicy("fully", directory));
      if (policy.expiresAt === undefined || Date.now() <= policy.expiresAt) workspacePolicy = policy;
      break;
    } catch {
      // Try the parent directory: the engine may run at a worktree root while
      // the server wrote the policy into the selected workspace directory.
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }

  let globalPolicy: AutonomyPolicy | null = null;
  try {
    const parsed: unknown = JSON.parse(await readFile(globalAutonomySessionPolicyPath(sessionId), "utf8"));
    if (isRecord(parsed)) {
      const policy = normalizeAutonomyPolicy(parsed, process.cwd(), defaultAutonomyPolicy("fully", process.cwd()));
      if (policy.expiresAt === undefined || Date.now() <= policy.expiresAt) globalPolicy = policy;
    }
  } catch {
    // The workspace copy is the only source when no global policy exists.
  }

  if (!workspacePolicy) return globalPolicy;
  if (!globalPolicy) return workspacePolicy;
  return globalPolicy.createdAt >= workspacePolicy.createdAt ? globalPolicy : workspacePolicy;
}

export async function readAutonomyConfig(workspaceRoot: string): Promise<AutonomyConfig> {
  try {
    const parsed: unknown = JSON.parse(await readFile(autonomyConfigPath(workspaceRoot), "utf8"));
    return normalizeAutonomyConfig(parsed, workspaceRoot);
  } catch {
    return normalizeAutonomyConfig({}, workspaceRoot);
  }
}

export async function writeAutonomyConfig(
  workspaceRoot: string,
  input: unknown,
): Promise<AutonomyConfig> {
  const next = normalizeAutonomyConfig(input, workspaceRoot);
  await writeJsonAtomic(autonomyConfigPath(workspaceRoot), next);
  return next;
}

/** Append one sanitized JSON line to the execution journal. Never throws. */
export async function appendAutonomyJournalLine(
  workspaceRoot: string,
  executionId: string,
  entry: unknown,
): Promise<void> {
  try {
    const path = autonomyJournalPath(workspaceRoot, executionId);
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    // Journaling must not block the execution itself.
  }
}
