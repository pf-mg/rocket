/**
 * Runtime OpenCode configuration injected via a server-managed config file
 * passed to the engine as OPENCODE_CONFIG.
 *
 * This is the single source of truth for the openwork agent definition,
 * plugins, and any other config that should be injected at runtime rather
 * than written to the user's own config files. Both cli.ts and embedded.ts
 * use this.
 *
 * The engine re-reads the OPENCODE_CONFIG file from disk on every instance
 * rebuild (e.g. /instance/dispose), so the file is synchronized on every
 * runtime-DB write — unlike the previous OPENCODE_CONFIG_CONTENT env var,
 * which was frozen at spawn and reverted MCP state on each dispose.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  openworkExtensionsPreviewPluginPath,
  openworkPathNormalizerPluginPath,
  openworkCapabilitiesKnowledgePluginPath,
  openworkAnthropicAdaptiveThinkingPluginPath,
  openworkAnthropicToolSchemaPluginPath,
  openworkOfficeAttachmentsPluginPath,
  openworkSpreadsheetsPluginPath,
  openworkChromeDevtoolsPluginPath,
  openworkPdfAttachmentsPluginPath,
  openworkTemplateStudioPluginPath,
  openworkSkillMemoryPluginPath,
  openworkAutonomyPluginPath,
  openworkWorkspaceRagPluginPath,
  rocketShellEnvPluginPath,
  rocketCompactionGuardPluginPath,
  rocketTodoReminderPluginPath,
  rocketWorkspaceConfigPluginPath,
} from "./openwork-extensions-plugin-path.js";
import type { ServerConfig } from "./types.js";
import { runtimeStorageDir } from "./runtime-db.js";
import {
  onRuntimeOpencodeConfigWrite,
  isEngineGlobalRuntimeConfigId,
  readGlobalRuntimeOpencodeConfig,
  runtimeDisabledProviderList,
  runtimeMcpMap,
  runtimeProviderMap,
  runtimePluginList,
  type RuntimeOpencodeConfig,
} from "./runtime-opencode-config-store.js";
import { CONNECT_MCP_SERVER_NAME_PREFIX } from "./connect-mcp-server-catalog.js";
import { OPENWORK_AGENT_PROMPT } from "./openwork-agent-prompt.js";
import { autonomyInternalDirectories, autonomyTempDirectories } from "./autonomy-policy.js";
import { serverRocketPaths, type RocketPaths } from "./rocket-paths.js";
import { TEMPLATE_DESIGNER_AGENT, TEMPLATE_DESIGNER_PROMPT } from "./template-studio-prompt.js";

export async function buildOpenworkRuntimeConfigObject(
  config?: ServerConfig,
): Promise<Record<string, unknown>> {
  // Workspace-independent by design: the injected engine config file is
  // rendered from the ENGINE_GLOBAL runtime row plus static built-ins only,
  // so workspace activation rewrites identical bytes and never varies the
  // engine-pool fingerprint. Per-workspace MCPs reach the engine through the
  // dynamic push path instead.
  const runtimeConfig = config ? await readGlobalRuntimeOpencodeConfig(config) : {};
  return buildOpenworkRuntimeConfigObjectFromSnapshot(runtimeConfig);
}

export function buildOpenworkRuntimeConfigObjectFromSnapshot(
  runtimeConfig: RuntimeOpencodeConfig,
  paths: RocketPaths = serverRocketPaths(),
): Record<string, unknown> {
  const disabledProviders = runtimeDisabledProviderList(runtimeConfig);
  const provider = runtimeProviderMap(runtimeConfig);
  // Product assets plus OS scratch space. Temporary files are never artifacts,
  // but scripts and document tools use them without a permission question.
  const internalDirectoryPermissions = Object.fromEntries(
    [...autonomyInternalDirectories(paths), ...autonomyTempDirectories()].flatMap((directory) => [
      [`${directory}/*`, "allow"],
      [`${directory}/**`, "allow"],
    ]),
  );
  return {
    ...runtimeConfig,
    default_agent: runtimeConfig.default_agent ?? "openwork",
    agent: {
      openwork: {
        description: "OpenWork default agent",
        mode: "primary",
        temperature: 0.2,
        prompt: OPENWORK_AGENT_PROMPT,
        permission: {
          // The engine denies the native question tool for custom agents. The
          // default OpenWork agent must opt back in so it can pause a run and
          // wait for a decision or an artifact review instead of ending the
          // turn with a prose question.
          question: "allow",
          // Templates, skills, apps and MCP configuration live outside the
          // workspace but are product assets, not user external folders.
          external_directory: internalDirectoryPermissions,
          skill: {
            // OpenWork supplies its own current skill routing and no longer
            // supports these engine or legacy workspace skills.
            "customize-opencode": "deny",
            "get-started": "deny",
            "command-creator": "deny",
            "agent-creator": "deny",
            "plugin-creator": "deny",
          },
        },
      },
      [TEMPLATE_DESIGNER_AGENT]: {
        description: "Designs document templates inside an isolated draft.",
        mode: "primary",
        hidden: true,
        temperature: 0.2,
        prompt: TEMPLATE_DESIGNER_PROMPT,
        permission: {
          bash: "deny",
          webfetch: "deny",
          task: "deny",
          // Drafts live outside the workspace. The tool fence plugin and the
          // read/edit rules below still restrict this agent to template-drafts;
          // this only stops the engine from pausing every tool call on an
          // approval prompt that the Studio cannot answer.
          external_directory: "allow",
          read: {
            "**/template-drafts/**": "allow",
            "*": "deny",
          },
          edit: {
            "**/template-drafts/**": "allow",
            "*": "deny",
          },
        },
      },
    },
    plugin: [
      // Restores the user's original environment for agent shell commands.
      rocketShellEnvPluginPath(),
      // Loads agents, commands and skills from <workspace>/.rocket/ per
      // engine instance (the engine runs with project config disabled).
      rocketWorkspaceConfigPluginPath(),
      openworkPathNormalizerPluginPath(),
      openworkChromeDevtoolsPluginPath(),
      // Registration order is prompt order: the knowledge plugin appends the
      // operating rules first, then the extensions plugin adds app-control
      // mechanics, live Connect steering, and the remote skill and Automation
      // catalogs, so rules precede state and state precedes data.
      openworkCapabilitiesKnowledgePluginPath(),
      openworkExtensionsPreviewPluginPath(),
      openworkOfficeAttachmentsPluginPath(),
      openworkSpreadsheetsPluginPath(),
      openworkPdfAttachmentsPluginPath(),
      // Skill memory attaches validated operational knowledge after the
      // engine's native `skill` tool loads a SKILL.md. It never rewrites the
      // skill file and is a no-op for skills without memory.
      openworkSkillMemoryPluginPath(),
      // Autonomy resolves only permission prompts authorized by a per-session
      // policy written by the execution orchestrator. Engine denies stay denies.
      openworkAutonomyPluginPath(),
      // Workspace RAG retrieves chunks for the current prompt and exposes
      // workspace_search; it fails open when the index is disabled/absent.
      openworkWorkspaceRagPluginPath(),
      openworkTemplateStudioPluginPath(),
      // Stops automatic compaction from looping when the fixed instructions
      // and tools already fill the model context.
      rocketCompactionGuardPluginPath(),
      // Reminds the model to keep the todo list (the progress panel) current.
      rocketTodoReminderPluginPath(),
      openworkAnthropicAdaptiveThinkingPluginPath(),
      openworkAnthropicToolSchemaPluginPath(),
      ...runtimePluginList(runtimeConfig),
    ],
    ...(disabledProviders.length ? { disabled_providers: disabledProviders } : {}),
    mcp: Object.fromEntries(Object.entries(runtimeMcpMap(runtimeConfig))
      .filter(([name]) => !name.startsWith(CONNECT_MCP_SERVER_NAME_PREFIX))),
    ...(Object.keys(provider).length ? { provider } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableJsonValue(value[key])]),
  );
}

function stableStringify(value: unknown): string {
  return JSON.stringify(stableJsonValue(value));
}

export async function buildOpenworkRuntimeConfig(config?: ServerConfig): Promise<string> {
  return stableStringify(await buildOpenworkRuntimeConfigObject(config));
}

export function openworkRuntimeConfigFilePath(config: ServerConfig): string {
  return join(runtimeStorageDir(config), "runtime-opencode-config.json");
}

// Serialize file writes per path so a slow older write can never land after
// (and clobber) a newer one. Content is built inside the queued job so each
// job reads the latest runtime-DB state.
export interface OpenworkRuntimeConfigWriteResult {
  path: string;
  changed: boolean;
}

const fileWriteQueue = new Map<string, Promise<OpenworkRuntimeConfigWriteResult>>();

/**
 * Rebuild the engine-visible runtime config file from the runtime DB.
 * Atomic (temp file + rename) so the engine never reads a partial file
 * mid-dispose.
 */
export async function writeOpenworkRuntimeConfigFile(
  config: ServerConfig,
): Promise<OpenworkRuntimeConfigWriteResult> {
  const path = openworkRuntimeConfigFilePath(config);
  const job = async () => {
    const content = await buildOpenworkRuntimeConfig(config);
    const current = await readFile(path, "utf8").catch(() => undefined);
    if (current === content) return { path, changed: false };
    await mkdir(runtimeStorageDir(config), { recursive: true });
    const tmp = `${path}.${randomUUID()}.tmp`;
    await writeFile(tmp, content, "utf8");
    await rename(tmp, path);
    return { path, changed: true };
  };
  const previous = fileWriteQueue.get(path) ?? Promise.resolve();
  const next = previous.then(job, job);
  fileWriteQueue.set(path, next);
  return await next;
}

/**
 * Keep the runtime config file in sync with the runtime DB so every engine
 * instance rebuild reads fresh state instead of a spawn-time snapshot.
 * Returns an unsubscribe function.
 */
export function keepOpenworkRuntimeConfigFileFresh(config: ServerConfig): () => void {
  return onRuntimeOpencodeConfigWrite((writeConfig, writtenWorkspaceId) => {
    if (!isEngineGlobalRuntimeConfigId(writtenWorkspaceId)) return;
    void writeOpenworkRuntimeConfigFile(writeConfig).catch(() => undefined);
  });
}
