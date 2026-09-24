/**
 * Claude Code plugin bundle compatibility.
 *
 * Resolves a GitHub repo containing a Claude Code plugin
 * (`.claude-plugin/plugin.json` + `.mcp.json` + `skills/` + `commands/` +
 * `agents/`) into the existing CloudPluginResolved shape, so installation
 * reuses installCloudPlugin: namespacing, Claude frontmatter translation,
 * MCP registration, the install registry, uninstall, approvals, and reload
 * events all come for free.
 *
 * Format reference: https://code.claude.com/docs/en/plugins-reference
 */
import { ApiError } from "./errors.js";
import { parseFrontmatter } from "./frontmatter.js";
import type { CloudPluginResolved } from "./cloud-plugins.js";
import { externalFetch } from "./server-fetch.js";

export type ClaudePluginSource = {
  owner: string;
  repo: string;
  ref: string | null;
  dir: string | null;
  /**
   * Raw path segments after `/tree/` when present. Branch names may contain
   * slashes (e.g. `release/v1`), so the ref/dir split is ambiguous from the
   * URL alone — the resolver tries candidates against the trees API.
   */
  treeSegments: string[] | null;
};

export type ClaudePluginComponent = {
  type: "mcp" | "skill" | "command" | "agent";
  name: string;
  description: string | null;
  /**
   * Companion files bundled with the skill, relative to the skill directory
   * (e.g. `references/tips.md`). Installed alongside SKILL.md.
   */
  extraFiles?: string[];
};

export type ClaudePluginPreview = {
  pluginId: string;
  name: string;
  description: string | null;
  version: string | null;
  source: { owner: string; repo: string; ref: string; dir: string | null };
  components: ClaudePluginComponent[];
  warnings: string[];
};

export type ClaudePluginBundle = {
  resolved: CloudPluginResolved;
  preview: ClaudePluginPreview;
};

function githubApiBase(): string {
  return (process.env.OPENWORK_GITHUB_API_BASE?.trim() || "https://api.github.com").replace(/\/+$/, "");
}

function githubRawBase(): string {
  return (process.env.OPENWORK_GITHUB_RAW_BASE?.trim() || "https://raw.githubusercontent.com").replace(/\/+$/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// GitHub owners are alphanumeric + hyphen; repos additionally allow dots and underscores.
const GITHUB_OWNER_RE = /^[A-Za-z0-9-]+$/;
const GITHUB_REPO_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Accepts `https://github.com/owner/repo`, `github.com/owner/repo`,
 * `owner/repo`, with optional `.git` suffix and `/tree/<ref>(/<subdir>)`.
 */
export function parseClaudePluginSource(input: string): ClaudePluginSource {
  // Drop query strings and hash fragments (e.g. ?tab=readme-ov-file).
  const trimmed = (input.split(/[?#]/)[0] ?? "").trim();
  if (!trimmed) throw new ApiError(400, "invalid_plugin_url", "GitHub URL is required");
  const withoutProtocol = trimmed.replace(/^https?:\/\//, "");
  const hadHost = /^[A-Za-z0-9.-]+\.[A-Za-z]{2,}\//.test(withoutProtocol);
  if (hadHost && !withoutProtocol.startsWith("github.com/")) {
    throw new ApiError(400, "invalid_plugin_url", "Only github.com sources are supported");
  }
  const path = hadHost ? withoutProtocol.slice(withoutProtocol.indexOf("/") + 1) : withoutProtocol;
  const parts = path.split("/").filter(Boolean);
  const owner = parts[0] ?? "";
  const repo = (parts[1] ?? "").replace(/\.git$/, "");
  if (!GITHUB_OWNER_RE.test(owner) || !GITHUB_REPO_RE.test(repo)) {
    throw new ApiError(400, "invalid_plugin_url", "Expected a GitHub repo URL like https://github.com/owner/repo");
  }
  let ref: string | null = null;
  let dir: string | null = null;
  let treeSegments: string[] | null = null;
  if (parts[2] === "tree" && parts[3]) {
    treeSegments = parts.slice(3);
    ref = parts[3] ?? null;
    const rest = parts.slice(4);
    if (rest.length > 0) dir = rest.join("/");
  }
  return { owner, repo, ref, dir, treeSegments };
}

async function fetchGithubJson(url: string): Promise<unknown> {
  const response = await externalFetch(url, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "openwork-server" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new ApiError(502, "plugin_fetch_failed", `Failed to fetch plugin data (${response.status}): ${text || url}`);
  }
  return response.json();
}

async function fetchGithubText(url: string): Promise<string> {
  const response = await externalFetch(url, {
    headers: { Accept: "text/plain", "User-Agent": "openwork-server" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new ApiError(502, "plugin_fetch_failed", `Failed to fetch plugin file (${response.status}): ${text || url}`);
  }
  return response.text();
}

type TreeEntry = { path: string; sha: string; size: number | null };

async function fetchRepoTree(source: ClaudePluginSource, ref: string): Promise<TreeEntry[]> {
  const url = `${githubApiBase()}/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`;
  const tree = await fetchGithubJson(url);
  const entries = isRecord(tree) && Array.isArray(tree.tree) ? tree.tree : [];
  return entries.flatMap((entry) => {
    if (!isRecord(entry) || entry.type !== "blob") return [];
    if (typeof entry.path !== "string" || typeof entry.sha !== "string") return [];
    return [{
      path: entry.path,
      sha: entry.sha,
      size: typeof entry.size === "number" && Number.isFinite(entry.size) && entry.size >= 0 ? entry.size : null,
    }];
  });
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

async function resolveDefaultBranch(source: ClaudePluginSource): Promise<string> {
  const url = `${githubApiBase()}/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}`;
  try {
    const info = await fetchGithubJson(url);
    if (isRecord(info) && typeof info.default_branch === "string" && info.default_branch.trim()) {
      return info.default_branch.trim();
    }
  } catch {
    // Fall through to "main" below.
  }
  return "main";
}

function rawFileUrl(source: ClaudePluginSource, ref: string, path: string): string {
  const segments = path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  // Branch names may contain slashes; raw URLs expect them as path segments.
  const refSegments = ref.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  return `${githubRawBase()}/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/${refSegments}/${segments}`;
}

// Branch names may contain slashes (release/v1), so a /tree/<...> URL is
// ambiguous between ref and subdirectory. Try progressively longer refs
// against the trees API and use the first that resolves.
async function resolveRefAndTree(
  source: ClaudePluginSource,
  explicitRef: string | undefined,
): Promise<{ ref: string; dir: string | null; tree: TreeEntry[] }> {
  const candidates: Array<{ ref: string; dir: string | null }> = [];
  if (explicitRef) {
    let dir = source.dir;
    if (source.treeSegments) {
      const joined = source.treeSegments.join("/");
      dir = joined === explicitRef
        ? null
        : joined.startsWith(`${explicitRef}/`)
          ? joined.slice(explicitRef.length + 1)
          : source.dir;
    }
    candidates.push({ ref: explicitRef, dir });
  } else if (source.treeSegments && source.treeSegments.length > 0) {
    for (let index = 1; index <= source.treeSegments.length; index += 1) {
      candidates.push({
        ref: source.treeSegments.slice(0, index).join("/"),
        dir: index < source.treeSegments.length ? source.treeSegments.slice(index).join("/") : null,
      });
    }
  } else {
    candidates.push({ ref: await resolveDefaultBranch(source), dir: null });
  }

  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const tree = await fetchRepoTree(source, candidate.ref);
      return { ref: candidate.ref, dir: candidate.dir, tree };
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError instanceof Error) throw lastError;
  throw new ApiError(404, "plugin_ref_not_found", "Could not resolve the requested branch or tag");
}

// Find the plugin root: the given subdir, the repo root, or the shallowest
// directory containing `.claude-plugin/plugin.json`.
function locatePluginRoot(tree: TreeEntry[], dir: string | null): string {
  const manifestPaths = tree
    .map((entry) => entry.path)
    .filter((path) => path === ".claude-plugin/plugin.json" || path.endsWith("/.claude-plugin/plugin.json"));
  if (dir) {
    const normalized = dir.replace(/\/+$/, "");
    const expected = `${normalized}/.claude-plugin/plugin.json`;
    if (!manifestPaths.includes(expected)) {
      throw new ApiError(404, "plugin_manifest_not_found", `No .claude-plugin/plugin.json found under ${normalized}/`);
    }
    return `${normalized}/`;
  }
  if (manifestPaths.length === 0) {
    throw new ApiError(404, "plugin_manifest_not_found", "No .claude-plugin/plugin.json found in this repository");
  }
  manifestPaths.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const shallowest = manifestPaths[0]!;
  const root = shallowest.slice(0, shallowest.length - ".claude-plugin/plugin.json".length);
  const sameDepth = manifestPaths.filter((path) => path.split("/").length === shallowest.split("/").length);
  if (sameDepth.length > 1) {
    const candidates = sameDepth
      .map((path) => path.slice(0, path.length - "/.claude-plugin/plugin.json".length))
      .join(", ");
    throw new ApiError(400, "plugin_ambiguous", `Multiple plugins found (${candidates}). Add the plugin directory to the URL, e.g. /tree/main/<dir>.`);
  }
  return root;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readPathList(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) return value.flatMap((entry) => (typeof entry === "string" && entry.trim() ? [entry.trim()] : []));
  return [];
}

function normalizeRelative(root: string, path: string): string | null {
  const trimmed = path.trim();
  // "./", ".", and "/" all reference the directory itself (plugin root or subdir).
  if (!trimmed || trimmed === "." || trimmed === "./" || trimmed === "/") return root;
  const cleaned = trimmed.replace(/^\.\//, "").replace(/^\/+/, "");
  if (!cleaned || cleaned === ".") return root;
  if (cleaned.split("/").some((part) => part === ".." || part === ".")) return null;
  return `${root}${cleaned}`;
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current]!);
    }
  });
  await Promise.all(workers);
  return results;
}

const CLAUDE_PLUGIN_ROOT_VAR = "${CLAUDE_PLUGIN_ROOT}";

function mcpConfigReferencesPluginRoot(config: unknown): boolean {
  if (typeof config === "string") return config.includes(CLAUDE_PLUGIN_ROOT_VAR);
  if (Array.isArray(config)) return config.some((entry) => mcpConfigReferencesPluginRoot(entry));
  if (isRecord(config)) return Object.values(config).some((entry) => mcpConfigReferencesPluginRoot(entry));
  return false;
}

export async function resolveClaudePluginBundle(input: { url: string; ref?: string }): Promise<ClaudePluginBundle> {
  const source = parseClaudePluginSource(input.url);
  const { ref, dir, tree } = await resolveRefAndTree(source, input.ref?.trim() || undefined);
  const root = locatePluginRoot(tree, dir);
  const treeByPath = new Map(tree.map((entry) => [entry.path, entry]));
  const warnings: string[] = [];

  const manifestPath = `${root}.claude-plugin/plugin.json`;
  const manifestText = await fetchGithubText(rawFileUrl(source, ref, manifestPath));
  let manifest: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(manifestText);
    if (!isRecord(parsed)) throw new Error("not an object");
    manifest = parsed;
  } catch {
    throw new ApiError(400, "invalid_plugin_manifest", `${manifestPath} is not valid JSON`);
  }

  const pluginName = readString(manifest.displayName) ?? readString(manifest.name);
  if (!pluginName) {
    throw new ApiError(400, "invalid_plugin_manifest", `${manifestPath} is missing a plugin name`);
  }
  const description = readString(manifest.description);
  const version = readString(manifest.version);
  if (manifest.hooks !== undefined) {
    warnings.push("This plugin declares hooks, which OpenWork does not support yet. Hooks were skipped.");
  }

  // --- Collect component file paths -----------------------------------------
  const inTree = (path: string) => treeByPath.has(path);

  const collectMarkdown = (declared: string[], defaultDir: string): string[] => {
    const roots = declared.length > 0
      ? declared.map((entry) => normalizeRelative(root, entry)).filter((entry): entry is string => entry !== null)
      : [`${root}${defaultDir}`];
    const paths = new Set<string>();
    for (const entry of roots) {
      if (entry.endsWith(".md") && inTree(entry)) {
        paths.add(entry);
        continue;
      }
      // An entry resolving to the repo root ("" for a root-level plugin)
      // must match from "" — not "/" — otherwise nothing matches.
      const prefix = entry === "" ? "" : `${entry.replace(/\/+$/, "")}/`;
      for (const candidate of treeByPath.keys()) {
        if (candidate.startsWith(prefix) && candidate.endsWith(".md")) paths.add(candidate);
      }
    }
    return [...paths].sort();
  };

  const commandPaths = collectMarkdown(readPathList(manifest.commands), "commands");
  const agentPaths = collectMarkdown(readPathList(manifest.agents), "agents");

  // Skills are directories containing SKILL.md. Companion files in the same
  // directory (references/, scripts/, assets) are installed alongside
  // SKILL.md so relative links inside the skill keep working.
  const MAX_EXTRA_FILE_BYTES = 5 * 1024 * 1024;
  const MAX_EXTRA_FILES_PER_SKILL = 100;
  const MAX_TOTAL_EXTRA_BYTES_PER_SKILL = 20 * 1024 * 1024;
  const skillRoots = readPathList(manifest.skills).map((entry) => normalizeRelative(root, entry)).filter((entry): entry is string => entry !== null);
  const skillPrefixes = skillRoots.length > 0
    ? skillRoots.map((entry) => (entry === "" ? "" : `${entry.replace(/\/+$/, "")}/`))
    : [`${root}skills/`];
  const skillEntrypointSet = new Set(
    [...treeByPath.keys()].filter((path) => skillPrefixes.some((prefix) => path.startsWith(prefix)) && path.endsWith("/SKILL.md")),
  );
  // Single-skill plugins keep SKILL.md at the plugin root (e.g. skills: ["./"]
  // or no skills/ dir at all). The "/SKILL.md" suffix match above never fires
  // for that file, so add it explicitly. Reference:
  // https://code.claude.com/docs/en/plugins-reference — "a single SKILL.md
  // file at the plugin root".
  const rootSkillPath = `${root}SKILL.md`;
  if (inTree(rootSkillPath)) {
    const declaredRoot = skillRoots.some((entry) => entry === root);
    const noDeclaredSkills = skillRoots.length === 0;
    const hasNestedSkills = skillEntrypointSet.size > 0;
    if (declaredRoot || (noDeclaredSkills && !hasNestedSkills)) {
      skillEntrypointSet.add(rootSkillPath);
    }
  }
  const skillEntrypoints = [...skillEntrypointSet].sort();
  const extrasBySkill = new Map<string, string[]>();
  for (const entrypoint of skillEntrypoints) {
    const skillDir = entrypoint.slice(0, -"SKILL.md".length);
    // A root-level skill (SKILL.md at the plugin root) shares its directory
    // with the manifest, README, and repo scaffolding. Bundling everything
    // under it would install unrelated files, so only SKILL.md is installed.
    if (entrypoint === rootSkillPath) continue;
    const skillName = entrypoint.split("/").at(-2) ?? entrypoint;
    const candidates = [...treeByPath.keys()]
      .filter((path) => path.startsWith(skillDir) && path !== entrypoint)
      .filter((path) => {
        const rel = path.slice(skillDir.length);
        if (!rel || rel.length > 256 || rel.includes("\\")) return false;
        const parts = rel.split("/").filter(Boolean);
        return parts.length > 0 && parts.every((part) => part !== "." && part !== ".." && part.length <= 128);
      })
      .sort();
    const kept: string[] = [];
    const deferred: string[] = [];
    let totalBytes = 0;
    for (const repoPath of candidates) {
      const size = treeByPath.get(repoPath)?.size ?? null;
      if (size !== null && size > MAX_EXTRA_FILE_BYTES) {
        warnings.push(`Skipped ${repoPath} (${formatBytes(size)}): exceeds the ${formatBytes(MAX_EXTRA_FILE_BYTES)} per-file limit.`);
        continue;
      }
      if (kept.length >= MAX_EXTRA_FILES_PER_SKILL || (size !== null && totalBytes + size > MAX_TOTAL_EXTRA_BYTES_PER_SKILL)) {
        deferred.push(repoPath);
        continue;
      }
      kept.push(repoPath);
      totalBytes += size ?? 0;
    }
    if (deferred.length > 0) {
      warnings.push(`Skill "${skillName}" bundles more companion files than the install cap covers; skipped ${deferred.length} file(s).`);
    }
    if (kept.length > 0) extrasBySkill.set(entrypoint, kept);
  }

  // --- MCP servers -----------------------------------------------------------
  const mcpServers: Record<string, unknown> = {};
  const addMcpServers = (value: unknown) => {
    if (!isRecord(value)) return;
    const record = isRecord(value.mcpServers) ? value.mcpServers : value;
    for (const [name, config] of Object.entries(record)) {
      if (!isRecord(config)) continue;
      if (mcpConfigReferencesPluginRoot(config)) {
        warnings.push(`MCP server "${name}" uses \${CLAUDE_PLUGIN_ROOT} (a plugin-local command), which OpenWork does not support yet. It was skipped.`);
        continue;
      }
      mcpServers[name] = config;
    }
  };

  const declaredMcp = manifest.mcpServers;
  if (typeof declaredMcp === "string") {
    const mcpPath = normalizeRelative(root, declaredMcp);
    if (mcpPath && inTree(mcpPath)) {
      const text = await fetchGithubText(rawFileUrl(source, ref, mcpPath));
      try {
        addMcpServers(JSON.parse(text));
      } catch {
        warnings.push(`${mcpPath} is not valid JSON; its MCP servers were skipped.`);
      }
    }
  } else if (isRecord(declaredMcp)) {
    addMcpServers(declaredMcp);
  }
  const dotMcpPath = `${root}.mcp.json`;
  if (inTree(dotMcpPath)) {
    const text = await fetchGithubText(rawFileUrl(source, ref, dotMcpPath));
    try {
      addMcpServers(JSON.parse(text));
    } catch {
      warnings.push(`${dotMcpPath} is not valid JSON; its MCP servers were skipped.`);
    }
  }

  // --- Fetch component contents ----------------------------------------------
  type FetchedComponent = {
    type: "skill" | "command" | "agent";
    path: string;
    title: string;
    description: string | null;
    content: string;
    extraFiles: Array<{ path: string; content: string }>;
  };

  const componentInputs = [
    ...skillEntrypoints.map((path) => ({ type: "skill" as const, path })),
    ...commandPaths.map((path) => ({ type: "command" as const, path })),
    ...agentPaths.map((path) => ({ type: "agent" as const, path })),
  ];

  const fetched = await mapWithConcurrency(componentInputs, 6, async (item): Promise<FetchedComponent> => {
    const content = await fetchGithubText(rawFileUrl(source, ref, item.path));
    const { data } = parseFrontmatter(content);
    // Root-level skills (SKILL.md with no parent dir) have no directory name
    // to fall back to — use the plugin name so the install path stays stable.
    const fallbackTitle = item.type === "skill"
      ? (item.path === rootSkillPath ? pluginName : (item.path.split("/").at(-2) ?? "skill"))
      : (item.path.split("/").at(-1) ?? "").replace(/\.md$/, "");
    const frontmatterName = readString(data.name);
    return {
      type: item.type,
      path: item.path,
      title: item.type === "skill" && frontmatterName ? frontmatterName : fallbackTitle,
      description: readString(data.description),
      content,
      extraFiles: [],
    };
  });

  // Fetch skill companion files (references/, scripts/) so the installed
  // skill directory mirrors the repo layout.
  type ExtraInput = { skillPath: string; repoPath: string; rel: string };
  const extraInputs: ExtraInput[] = [];
  for (const [skillPath, repoPaths] of extrasBySkill) {
    const skillDir = skillPath.slice(0, -"SKILL.md".length);
    for (const repoPath of repoPaths) {
      extraInputs.push({ skillPath, repoPath, rel: repoPath.slice(skillDir.length) });
    }
  }
  const fetchedExtras = await mapWithConcurrency(extraInputs, 6, async (item): Promise<ExtraInput & { content: string | null; skipReason: string | null }> => {
    try {
      const content = await fetchGithubText(rawFileUrl(source, ref, item.repoPath));
      if (content.includes(String.fromCharCode(0))) return { ...item, content: null, skipReason: "binary" };
      if (content.length > MAX_EXTRA_FILE_BYTES) return { ...item, content: null, skipReason: "too-large" };
      return { ...item, content, skipReason: null };
    } catch {
      return { ...item, content: null, skipReason: "fetch-failed" };
    }
  });
  const extrasBySkillPath = new Map<string, Array<{ path: string; content: string }>>();
  for (const extra of fetchedExtras) {
    if (extra.content === null) {
      warnings.push(`Skipped ${extra.repoPath}: ${extra.skipReason === "binary" ? "binary files are not installed" : extra.skipReason === "too-large" ? `exceeds the ${formatBytes(MAX_EXTRA_FILE_BYTES)} per-file limit` : "download failed"}.`);
      continue;
    }
    const list = extrasBySkillPath.get(extra.skillPath) ?? [];
    list.push({ path: extra.rel, content: extra.content });
    extrasBySkillPath.set(extra.skillPath, list);
  }
  for (const component of fetched) {
    if (component.type !== "skill") continue;
    const extras = extrasBySkillPath.get(component.path);
    if (extras) component.extraFiles = extras.sort((a, b) => a.path.localeCompare(b.path));
  }

  // --- Assemble CloudPluginResolved -------------------------------------------
  const dirSuffix = dir ? `#${dir}` : "";
  const pluginId = `github:${source.owner}/${source.repo}${dirSuffix}`;
  const memberships: CloudPluginResolved["memberships"] = fetched.map((component) => ({
    configObjectId: component.path,
    configObject: {
      id: component.path,
      objectType: component.type,
      title: component.title,
      description: component.description,
      currentRelativePath: null,
      status: "active",
      updatedAt: null,
      latestVersion: {
        id: treeByPath.get(component.path)?.sha ?? component.path,
        rawSourceText: component.content,
        normalizedPayloadJson: null,
        ...(component.type === "skill" && component.extraFiles.length > 0 ? { extraFiles: component.extraFiles } : {}),
      },
    },
  }));

  if (Object.keys(mcpServers).length > 0) {
    memberships.push({
      configObjectId: `${pluginId}/mcp`,
      configObject: {
        id: `${pluginId}/mcp`,
        objectType: "mcp",
        title: `${pluginName} MCP`,
        description: null,
        currentRelativePath: null,
        status: "active",
        updatedAt: null,
        latestVersion: {
          id: treeByPath.get(dotMcpPath)?.sha ?? `${pluginId}/mcp`,
          rawSourceText: null,
          normalizedPayloadJson: { mcpServers },
        },
      },
    });
  }

  if (memberships.length === 0) {
    throw new ApiError(400, "plugin_empty", "This plugin has no MCP servers, skills, commands, or agents OpenWork can install.");
  }

  const resolved: CloudPluginResolved = {
    plugin: {
      id: pluginId,
      name: pluginName,
      description,
      updatedAt: null,
    },
    memberships,
  };

  const components: ClaudePluginComponent[] = [
    ...Object.keys(mcpServers).map((name) => ({ type: "mcp" as const, name, description: null })),
    ...fetched.map((component) => ({
      type: component.type,
      name: component.title,
      description: component.description,
      ...(component.type === "skill" && component.extraFiles.length > 0
        ? { extraFiles: component.extraFiles.map((extra) => extra.path) }
        : {}),
    })),
  ];

  return {
    resolved,
    preview: {
      pluginId,
      name: pluginName,
      description,
      version,
      source: { owner: source.owner, repo: source.repo, ref, dir },
      components,
      warnings,
    },
  };
}
