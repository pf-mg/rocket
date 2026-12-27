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
import { ROCKET_WORKSPACE_DIR_NAME } from "@openwork/paths";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { checkCommand, commandPackList, type CommandAction, type CommandFault, type CommandPack } from "./command-packs.js";
import { serverRocketPaths, type RocketPaths } from "./rocket-paths.js";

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
  /** Command packs: commands checked with their arguments, not as text. */
  packs?: CommandPack[];
  /** Refuses tools before the engine asks, as in batches, in other executions too. */
  guardTools?: boolean;
  maxAttempts: number;
  maxConcurrency: number;
  /**
   * When present, writes are accepted only inside these files or directories
   * (and the shared temporary directory), whatever `allowedDirectories` says.
   */
  writablePaths?: string[];
  /** Files or directories no tool may change, reported by name when denied. */
  protectedPaths?: string[];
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
  packs: CommandPack[];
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
  /** Permission packs that would have been enough. */
  packs?: string[];
  /** What the operation was for, to tell the person. */
  wanted?: string;
  fault?: string;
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
    packs: ["consult"],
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
    // A configuration saved before the packs gains nothing by itself.
    packs: value.packs !== undefined ? commandPackList(value.packs) : Object.keys(value).length > 0 ? [] : fallback.packs,
    maxAttempts: normalizeAttempts(value.maxAttempts, fallback.maxAttempts),
    maxConcurrency: normalizeConcurrency(value.maxConcurrency, fallback.maxConcurrency),
    retentionDays: Math.min(3650, Math.max(0, retention)),
  };
}

export function defaultAutonomyPolicy(
  mode: AutonomyMode,
  workspaceRoot: string,
  overrides: AutonomyPolicyInput = {},
  paths: RocketPaths = serverRocketPaths(),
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
    allowedDirectories: unique([resolve(workspaceRoot), ...autonomyInternalDirectories(paths)]),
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
  paths: RocketPaths = serverRocketPaths(),
): AutonomyPolicy {
  return defaultAutonomyPolicy(mode, workspaceRoot, {
    operations: config.operations,
    allowedDirectories: unique([
      resolve(workspaceRoot),
      ...config.allowedDirectories,
      ...autonomyInternalDirectories(paths),
    ]),
    artifactTypes: config.artifactTypes,
    onUnauthorized: mode === "fully" ? "block" : "ask",
    allowQuestions: config.operations.includes("question"),
    allowedCommands: config.allowedCommands,
    packs: config.packs,
    maxAttempts: config.maxAttempts,
    maxConcurrency: config.maxConcurrency,
    ...overrides,
  }, paths);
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
    ...(value.packs !== undefined || fallback.packs ? { packs: value.packs === undefined ? fallback.packs : commandPackList(value.packs) } : {}),
    ...(value.guardTools === true || fallback.guardTools ? { guardTools: true } : {}),
    maxAttempts: normalizeAttempts(value.maxAttempts, fallback.maxAttempts),
    maxConcurrency: normalizeConcurrency(value.maxConcurrency, fallback.maxConcurrency),
    ...(value.writablePaths !== undefined || fallback.writablePaths
      ? { writablePaths: value.writablePaths === undefined ? fallback.writablePaths : normalizeDirectoryList(value.writablePaths, workspaceRoot) }
      : {}),
    ...(value.protectedPaths !== undefined || fallback.protectedPaths
      ? { protectedPaths: value.protectedPaths === undefined ? fallback.protectedPaths : normalizeDirectoryList(value.protectedPaths, workspaceRoot) }
      : {}),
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

/** Files a pack is about: scripts to run, data to convert. */
const PACK_ARTIFACTS: Partial<Record<CommandPack, string[]>> = {
  scripts: ["py", "js", "mjs", "cjs", "ps1"],
  convert: ["xml", "sql", "tsv", "yaml", "yml"],
};

export function artifactTypeAllowed(policy: Pick<AutonomyPolicy, "artifactTypes" | "packs">, path: string): boolean {
  if (policy.artifactTypes.includes("any")) return true;
  const type = artifactTypeFromPath(path);
  return policy.artifactTypes.includes(type) || (policy.packs ?? []).some((pack) => PACK_ARTIFACTS[pack]?.includes(type));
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
      for (const key of ["filepath", "filePath", "path", "relativePath", "file", "movePath"]) push(entry[key]);
    }
  }
  const patterns = Array.isArray(permission.pattern) ? permission.pattern : permission.pattern ? [permission.pattern] : [];
  for (const pattern of patterns) {
    if (typeof pattern !== "string") continue;
    if (isAbsolute(expandHomePath(pattern)) || pattern.startsWith("~") || pattern.startsWith("$HOME")) push(pattern);
  }
  return unique(paths);
}

/**
 * Next to the absolute path of a file, the engine also names it relative to
 * the project, which is the root of the disk for a folder without Git. Read
 * against the workspace, that second name would point to another file. It is
 * dropped only when an absolute path of the same request, which is checked,
 * ends with it.
 */
function withoutRelativeAliases(paths: string[]): string[] {
  const absolute = paths.map(expandHomePath).filter((path) => isAbsolute(path)).map((path) => resolve(path));
  return paths.filter((path) => {
    if (isAbsolute(expandHomePath(path))) return true;
    const parts = path.split(/[\\/]+/).filter(Boolean);
    if (parts.length === 0 || parts.includes("..") || parts.includes(".")) return true;
    const ending = `${sep}${parts.join(sep)}`;
    return !absolute.some((candidate) => candidate.endsWith(ending));
  });
}

/** What the model reads when a refusal does not have to end its turn. */
export function autonomyDenialFeedback(decision: Pick<AutonomyDecision, "reason" | "packs" | "wanted" | "fault">): string {
  // Read by the conversation on screen, which explains the refusal to the person.
  const detail = decision.packs?.length || decision.wanted
    ? ` [permission packs=${decision.packs?.join(",") || "none"} action=${decision.wanted || "other"} fault=${decision.fault || "none"}]`
    : "";
  return [
    `Blocked by the autonomy policy: ${decision.reason}.${detail}`,
    "Nobody is available to approve it. Do not repeat it and do not try to work around it.",
    "Continue with the tools and folders that are authorized, finish what can be done and say in the final answer what was left out.",
  ].join(" ");
}

export type ToolRefusal = Omit<AutonomyDecision, "action"> & { message: string };

/**
 * Refuses a call of a batch before the engine asks for permission. Refusing the
 * question itself would also reject, without a reason, every other question
 * open in the conversation, and end the turn.
 */
export function refusedToolCall(
  policy: AutonomyPolicy,
  tool: string,
  args: unknown,
  workspaceRoot: string,
): ToolRefusal | null {
  // Only batches and tasks: there the engine always asks before a command.
  if ((!policy.writablePaths && !policy.guardTools) || policy.mode === "supervised") return null;
  const input = isRecord(args) ? args : {};
  const refuse = (decision: AutonomyDecision): ToolRefusal => ({ ...decision, message: autonomyDenialFeedback(decision) });
  const outside = tool.startsWith("browser_") ? "browser" : /^(?:webfetch|websearch|codesearch)$/.test(tool) ? "web" : null;
  if (outside) {
    if (policy.operations.includes(outside)) return null;
    return refuse({ action: "deny", operation: outside, reason: `operation "${outside}" is not authorized`, paths: [], packs: [outside], wanted: outside, fault: "pack" });
  }
  if (policy.mode !== "fully") return null;
  if (tool === "question") {
    const answers = policy.allowQuestions ? autoQuestionAnswers(input.questions) : [];
    // The plugin answers only when every question has an option to take.
    if (answers.length > 0 && Array.isArray(input.questions) && answers.length === input.questions.length) return null;
    return {
      operation: "question",
      reason: "nobody answers questions in this execution",
      paths: [],
      message: "Nobody will answer questions in this execution. Decide with what you have. If the work is done, write the final answer as plain text now.",
    };
  }
  const permission: PermissionLike | null = tool === "bash" && typeof input.command === "string"
    ? { type: "bash", metadata: { command: input.command, workdir: input.workdir } }
    : policy.writablePaths && (tool === "write" || tool === "edit") && typeof input.filePath === "string"
      ? { type: "edit", metadata: { filepath: input.filePath } }
      : null;
  if (!permission) return null;
  const decision = evaluateAutonomyPermission(policy, permission, workspaceRoot);
  return decision.action === "deny" ? refuse(decision) : null;
}

/** Refusals answered with feedback in one conversation; the next one ends the turn. */
export const MAX_DENIAL_FEEDBACK = 10;

/** Real location of a path that may not exist yet. */
function realTarget(path: string): string {
  let current = resolve(path);
  const missing: string[] = [];
  while (true) {
    try {
      return join(realpathSync(current), ...missing);
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(path);
      missing.unshift(basename(current));
      current = parent;
    }
  }
}

/** A link inside a writable directory must not lead a write out of it. */
export function isWritableByPolicy(policy: Pick<AutonomyPolicy, "writablePaths" | "protectedPaths">, path: string): boolean {
  if (!policy.writablePaths) return true;
  const target = realTarget(path);
  const inside = (roots: string[]) => roots.some((root) => isPathInside(realTarget(root), target));
  // The temporary directory is free, except for what the person keeps in it.
  return inside(policy.writablePaths) || (inside(autonomyTempDirectories()) && !inside(policy.protectedPaths ?? []));
}

const READ_ONLY_TOOL = /^(?:read|glob|grep|list|ls|codesearch|websearch|webfetch|skill|question|todo\w*)$|(?:^|_)(?:read|inspect|search|query|context|list|get|view)$/i;
const WRITING_TOOL = /write|edit|patch|create|save|export|download|move|rename|delete|remove|copy/i;
const PATH_ARGUMENT = /path|file|dir|folder|destination|target|output|source|input/i;
const INPUT_ARGUMENT = /^(?:input|source|from|template)/i;

/**
 * Tools of plugins and MCP servers may write without asking the engine for
 * permission. Returns the first path such a call must not touch, or null.
 */
export function forbiddenToolTarget(
  policy: Pick<AutonomyPolicy, "writablePaths" | "protectedPaths">,
  tool: string,
  args: unknown,
  workspaceRoot: string,
): string | null {
  // Shell commands go through the permission question, matched as a whole.
  if (!policy.writablePaths || tool === "bash" || READ_ONLY_TOOL.test(tool)) return null;
  const writes = WRITING_TOOL.test(tool);
  const consumes = /move|rename|delete|remove/i.test(tool);
  const visit = (value: unknown, key: string, depth: number): string | null => {
    if (depth > 6) return null;
    if (typeof value === "string") {
      if (!PATH_ARGUMENT.test(key) || !value.trim() || value.length > 4_096 || /[\n\r]|^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return null;
      const path = resolvePolicyPath(workspaceRoot, value.trim());
      const isInput = INPUT_ARGUMENT.test(key) && !consumes;
      if (writes && !isInput) return isWritableByPolicy(policy, path) ? null : path;
      if (isInput || isWritableByPolicy(policy, path)) return null;
      return policy.protectedPaths?.some((root) => isPathInside(realTarget(root), realTarget(path))) ? path : null;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        const found = visit(entry, key, depth + 1);
        if (found) return found;
      }
      return null;
    }
    if (isRecord(value)) {
      for (const [name, entry] of Object.entries(value)) {
        const found = visit(entry, name, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  return visit(args, "", 0);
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
  detail: Pick<AutonomyDecision, "packs" | "wanted" | "fault"> = {},
): AutonomyDecision {
  const action: AutonomyDecisionAction = policy.onUnauthorized === "ask" ? "ask" : "deny";
  return { action, operation, reason, paths, ...detail };
}

/** What configures Rocket, the engine or the terminal is not a document. */
function isConfigurationPath(root: string, path: string): boolean {
  const parts = relative(root, path).split(sep);
  return parts.some((part) => part.startsWith(".")) || /^(?:opencode\.jsonc?|agents\.md|claude\.md)$/i.test(parts.at(-1) ?? "");
}

/** Checks a whole command against the packs; without them, says which would do. */
export function checkPolicyCommand(
  policy: AutonomyPolicy,
  command: string,
  workspaceRoot: string,
  workdir?: unknown,
): { ok: true } | { ok: false; reason: string; packs: CommandPack[]; wanted: CommandAction; fault: CommandFault } {
  // Rocket keeps settings and keys in its own folders.
  const internal = autonomyInternalDirectories(serverRocketPaths()).map(realTarget);
  const roots = policy.allowedDirectories.map(realTarget).filter((root) => !internal.includes(root));
  const rootOf = (path: string) => roots.find((root) => isPathInside(root, path));
  const canRead = (path: string) => policy.operations.includes("read") && rootOf(path) !== undefined;
  const canWrite = (path: string) => {
    const root = rootOf(path);
    return root !== undefined && isWritableByPolicy(policy, path)
      && !isConfigurationPath(root, path) && !internal.some((entry) => isPathInside(entry, path) && !isPathInside(entry, root));
  };
  const cwd = typeof workdir === "string" && workdir.trim() ? resolvePolicyPath(workspaceRoot, workdir.trim()) : resolve(workspaceRoot);
  const context = {
    packs: policy.packs ?? [],
    cwd: realTarget(cwd),
    canRead,
    canWrite,
    canCreate: (path: string) => policy.operations.includes("write") && canWrite(path) && artifactTypeAllowed(policy, path),
    unixShell: /(?:^|[\\/])(?:ba|z|da|fi)?sh(?:\.exe)?$/i.test(process.env.SHELL?.trim() ?? ""),
  };
  if (!canRead(context.cwd)) {
    return { ok: false, reason: `the command would run outside the authorized folders: ${cwd}`, packs: [], wanted: "other", fault: "outside" };
  }
  const result = checkCommand(command, context);
  return result.ok ? result : { ok: false, reason: result.message.replace(/\.$/, ""), packs: result.packs, wanted: result.action, fault: result.fault };
}

function shellCommands(permission: PermissionLike): string[] {
  const command = permission.metadata?.command;
  if (typeof command === "string" && command.trim()) return [command.trim()];
  const patterns = permission.metadata?.patterns ?? permission.pattern;
  return (Array.isArray(patterns) ? patterns : [patterns])
    .flatMap((entry) => (typeof entry === "string" && entry.trim() ? [entry.trim()] : []));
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
  // The patterns of a command are the command itself, never a path.
  const paths = operation === "shell"
    ? shellCommands(permission)
    : withoutRelativeAliases(permissionPaths(permission)).map((path) => resolvePolicyPath(workspaceRoot, path));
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
      if (operation === "write" && !isWritableByPolicy(policy, path)) {
        return {
          action: "deny",
          operation,
          reason: `target is read-only in this execution: ${path}`,
          paths: [path, ...paths.filter((entry) => entry !== path)],
        };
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
    const command = typeof permission.metadata?.command === "string" ? permission.metadata.command.trim() : "";
    const listed = (value: string) => allowedOperation && matchesCommandPattern(value, policy.allowedCommands);
    if (!command) {
      // Only pieces of the command are known, so the packs cannot vouch for it.
      if (allowedOperation && (paths.length === 0 || paths.every(listed))) return { action: "allow", operation, reason: "shell is authorized", paths };
      return unauthorizedDecision(policy, operation, allowedOperation ? "shell command does not match an authorized pattern" : "shell is not authorized", paths);
    }
    if (listed(command)) return { action: "allow", operation, reason: "shell is authorized", paths };
    const checked = checkPolicyCommand(policy, command, workspaceRoot, permission.metadata?.workdir);
    if (checked.ok) return { action: "allow", operation, reason: "the command is in an active permission pack", paths };
    return unauthorizedDecision(policy, operation, checked.reason, paths, { packs: checked.packs, wanted: checked.wanted, fault: checked.fault });
  }

  if (operation === "read" || operation === "web" || operation === "browser") {
    if (!allowedOperation) {
      const outside = operation === "read" ? {} : { packs: [operation], wanted: operation, fault: "pack" };
      return unauthorizedDecision(policy, operation, `operation "${operation}" is not authorized`, paths, outside);
    }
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

export const AUTONOMY_STORAGE_DIR = join(ROCKET_WORKSPACE_DIR_NAME, "autonomous-executions");
export const AUTONOMY_POLICIES_DIR = join(AUTONOMY_STORAGE_DIR, "policies");

function envValue(key: string): string {
  return process.env[key]?.trim() ?? "";
}

/**
 * Directories owned by Rocket. Templates, skills, apps and MCP configuration
 * live under the Rocket app and cache roots; folders of other tools are never
 * authorized implicitly.
 */
export function autonomyInternalDirectories(paths: RocketPaths): string[] {
  return unique([paths.appRoot, paths.cacheRoot].map((entry) => resolve(entry)));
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

export function autonomyGlobalPoliciesDir(paths: RocketPaths): string {
  const override = envValue("OPENWORK_AUTONOMY_GLOBAL_DIR");
  return override ? resolve(override) : join(paths.serverState, "autonomy", "policies");
}

export function globalAutonomySessionPolicyPath(paths: RocketPaths, sessionId: string): string {
  return join(autonomyGlobalPoliciesDir(paths), `${sanitizeId(sessionId)}.json`);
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
  options: { global?: boolean; paths?: RocketPaths } = {},
): Promise<string> {
  const path = autonomySessionPolicyPath(workspaceRoot, sessionId);
  const payload = {
    ...policy,
    expiresAt: policy.expiresAt ?? Date.now() + 24 * 60 * 60 * 1000,
  };
  await writeJsonAtomic(path, payload);
  if (options.global) {
    await writeJsonAtomic(globalAutonomySessionPolicyPath(options.paths ?? serverRocketPaths(), sessionId), payload);
  }
  return path;
}

export async function removeAutonomySessionPolicy(
  workspaceRoot: string,
  sessionId: string,
  paths: RocketPaths = serverRocketPaths(),
): Promise<void> {
  await Promise.all([
    rm(autonomySessionPolicyPath(workspaceRoot, sessionId), { force: true }),
    rm(globalAutonomySessionPolicyPath(paths, sessionId), { force: true }),
  ]);
}

export async function readAutonomySessionPolicy(
  workspaceRoot: string,
  sessionId: string,
  paths: RocketPaths = serverRocketPaths(),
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
    const parsed: unknown = JSON.parse(await readFile(globalAutonomySessionPolicyPath(paths, sessionId), "utf8"));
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
  // A window from before the packs does not know it would turn them off.
  const known = !isRecord(input) || input.packs !== undefined ? input : { ...input, packs: (await readAutonomyConfig(workspaceRoot)).packs };
  const next = normalizeAutonomyConfig(known, workspaceRoot);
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
