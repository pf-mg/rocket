import { applyEdits, modify, parse, printParseErrorCode } from "jsonc-parser";
import type { McpServerConfig, McpServerEntry } from "./types";
import { readOpencodeConfig, writeOpencodeConfig } from "./lib/desktop";

type McpConfigValue = Record<string, unknown> | null | undefined;

type McpIdentity = {
  id?: string;
  serverName?: string;
  name: string;
};

export function normalizeMcpSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

export function canonicalMcpServerName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "mcp";
}

export function getMcpIdentityKey(entry: McpIdentity): string {
  return entry.id ?? entry.serverName ?? canonicalMcpServerName(entry.name);
}

export function validateMcpServerName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("server_name is required");
  }
  if (trimmed.startsWith("-")) {
    throw new Error("server_name must not start with '-'");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    throw new Error("server_name must be alphanumeric with '-' or '_'");
  }
  return trimmed;
}

type McpConfigScope = "project" | "global";

function mcpSectionOf(config: Record<string, unknown> | undefined) {
  const mcp = config?.["mcp"];
  return mcp && typeof mcp === "object" && !Array.isArray(mcp)
    ? mcp as Record<string, unknown>
    : null;
}

function mcpServersSectionOf(config: Record<string, unknown> | undefined) {
  const servers = mcpSectionOf(config)?.["servers"];
  return servers && typeof servers === "object" && !Array.isArray(servers)
    ? servers as Record<string, unknown>
    : null;
}

/** OpenCode V2 nests servers under `mcp.servers`; keep older flat files working. */
function mcpConfigPath(config: Record<string, unknown> | undefined, name: string) {
  // If the file explicitly uses the V2 `mcp.servers` container, keep it.
  if (mcpServersSectionOf(config)) {
    return ["mcp", "servers", name];
  }
  return ["mcp", name];
}

function parseConfigOrThrow(raw: string): Record<string, unknown> | undefined {
  const parseErrors: Array<{ error: number; offset: number; length: number }> = [];
  const parsed = parse(raw, parseErrors, { allowTrailingComma: true }) as Record<string, unknown> | undefined;
  if (parseErrors.length > 0) {
    const details = parseErrors
      .map((entry) => printParseErrorCode(entry.error))
      .join(", ");
    throw new Error(`Failed to parse opencode config: ${details}`);
  }
  return parsed;
}

async function writeConfigOrThrow(scope: McpConfigScope, projectDir: string, raw: string) {
  const writeResult = await writeOpencodeConfig(
    scope,
    projectDir,
    raw.endsWith("\n") ? raw : `${raw}\n`,
  ) as { ok: boolean; stderr?: string; stdout?: string };
  if (!writeResult.ok) {
    throw new Error(writeResult.stderr || writeResult.stdout || "Failed to write opencode.json");
  }
}

export async function upsertMcpInConfig(
  scope: McpConfigScope,
  projectDir: string,
  name: string,
  config: Record<string, unknown>,
): Promise<void> {
  const configFile = await readOpencodeConfig(scope, projectDir) as { path: string; exists: boolean; content: string | null };
  const raw = configFile.exists && configFile.content?.trim()
    ? configFile.content
    : '{\n  "$schema": "https://opencode.ai/config.json"\n}\n';

  const existingConfig = parseConfigOrThrow(raw);
  const formattingOptions = { insertSpaces: true, tabSize: 2, eol: "\n" };
  let updated = applyEdits(
    raw,
    modify(raw, ["$schema"], "https://opencode.ai/config.json", { formattingOptions }),
  );
  updated = applyEdits(
    updated,
    modify(updated, mcpConfigPath(existingConfig, name), config, { formattingOptions }),
  );
  await writeConfigOrThrow(scope, projectDir, updated);
}

export async function setMcpEnabledInConfig(
  scope: McpConfigScope,
  projectDir: string,
  name: string,
  enabled: boolean,
): Promise<void> {
  const configFile = await readOpencodeConfig(scope, projectDir) as { path: string; exists: boolean; content: string | null };
  if (!configFile.exists || !configFile.content?.trim()) return;
  const raw = configFile.content;
  const existingConfig = parseConfigOrThrow(raw);
  const servers = mcpServersSectionOf(existingConfig);
  const mcpSection = mcpSectionOf(existingConfig);
  if (!(servers ? name in servers : Boolean(mcpSection && name in mcpSection))) return;

  const formattingOptions = { insertSpaces: true, tabSize: 2, eol: "\n" };
  const entryPath = mcpConfigPath(existingConfig, name);
  let updated = applyEdits(raw, modify(raw, [...entryPath, "enabled"], enabled, { formattingOptions }));
  updated = applyEdits(updated, modify(updated, [...entryPath, "disabled"], enabled ? undefined : true, { formattingOptions }));
  await writeConfigOrThrow(scope, projectDir, updated);
}

export async function removeMcpFromConfig(
  projectDir: string,
  name: string,
  scope: McpConfigScope = "project",
): Promise<void> {
  const configFile = await readOpencodeConfig(scope, projectDir) as { path: string; exists: boolean; content: string | null };
  const raw = configFile.exists && configFile.content?.trim()
    ? configFile.content
    : "{}\n";

  const existingConfig = parseConfigOrThrow(raw);
  const servers = mcpServersSectionOf(existingConfig);
  const mcpSection = mcpSectionOf(existingConfig);
  const exists = servers
    ? name in servers
    : Boolean(mcpSection && name in mcpSection);
  if (!exists) return;

  const formattingOptions = { insertSpaces: true, tabSize: 2, eol: "\n" };
  const updated = applyEdits(raw, modify(raw, mcpConfigPath(existingConfig, name), undefined, { formattingOptions }));
  await writeConfigOrThrow(scope, projectDir, updated);
}

export function parseMcpServersFromContent(content: string): McpServerEntry[] {
  if (!content.trim()) return [];

  try {
    const parsed = parse(content) as Record<string, unknown> | undefined;
    const mcp = parsed?.mcp as McpConfigValue;
    const servers = mcp && typeof mcp === "object" && !Array.isArray(mcp)
      ? (mcp as Record<string, unknown>)["servers"]
      : undefined;

    if (!mcp || typeof mcp !== "object") {
      return [];
    }

    const containers = [
      mcp as Record<string, unknown>,
      servers && typeof servers === "object" && !Array.isArray(servers)
        ? servers as Record<string, unknown>
        : null,
    ].filter((entry): entry is Record<string, unknown> => Boolean(entry));

    return containers.flatMap((container) => Object.entries(container).flatMap(([name, value]) => {
      // `servers` is the V2 container, not a server entry.
      if (name === "servers") return [];
      if (!value || typeof value !== "object") {
        return [];
      }

      const config = value as McpServerConfig;
      if (config.type !== "remote" && config.type !== "local") {
        return [];
      }

      return [{ name, config, source: "config.project" as const }];
    }));
  } catch {
    return [];
  }
}
