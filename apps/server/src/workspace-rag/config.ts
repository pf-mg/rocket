import { createHash } from "node:crypto";
import { readFile, rename, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_RAG_CONFIG,
  DEFAULT_SIMILARITY_PRESETS,
  LOCAL_E5_SMALL,
  RAG_CHUNKER_VERSION,
  RAG_SCHEMA_VERSION,
  type RagChunkingConfig,
  type RagProviderConfig,
  type RagRetrievalConfig,
  type RagWorkspaceConfig,
} from "./types.js";

export const RAG_DIR_NAME = ".rocket";
export const RAG_STORAGE_DIR_NAME = "rag";
export const RAG_CONFIG_FILENAME = "config.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function optionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function defaultLocalProvider(): RagProviderConfig {
  return { ...LOCAL_E5_SMALL };
}

export function normalizeProvider(value: unknown, fallback: RagProviderConfig = defaultLocalProvider()): RagProviderConfig {
  if (!isRecord(value)) return { ...fallback };
  const kind = value.kind === "openai" ? "openai" : value.kind === "local" ? "local" : fallback.kind;
  if (kind === "openai") {
    const fallbackOpenAi = fallback.kind === "openai" ? fallback : {
      kind: "openai" as const,
      id: "openai-compatible",
      baseUrl: "",
      model: "",
    };
    const baseUrl = stringValue(value.baseUrl, fallbackOpenAi.baseUrl);
    const model = stringValue(value.model, fallbackOpenAi.model);
    const id = stringValue(value.id, model || "openai-compatible");
    if (!baseUrl || !model) return { ...fallback };
    return {
      kind: "openai",
      id,
      baseUrl,
      model,
      ...(finiteOptional(value.dimensions) ? { dimensions: finiteOptional(value.dimensions)! } : {}),
      ...(typeof value.apiKeyEnv === "string" && value.apiKeyEnv.trim() ? { apiKeyEnv: value.apiKeyEnv.trim() } : {}),
    };
  }
  const fallbackLocal = fallback.kind === "local" ? fallback : LOCAL_E5_SMALL;
  return {
    kind: "local",
    id: stringValue(value.id, fallbackLocal.id),
    model: stringValue(value.model, fallbackLocal.model),
    dimensions: finiteNumber(value.dimensions, fallbackLocal.dimensions, 1, 65536),
    maxInputTokens: finiteNumber(value.maxInputTokens, fallbackLocal.maxInputTokens, 32, 131072),
    ...(typeof value.cacheDir === "string" && value.cacheDir.trim() ? { cacheDir: value.cacheDir.trim() } : {}),
  };
}

function finiteOptional(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function normalizeRetrieval(value: unknown, fallback: RagRetrievalConfig = DEFAULT_RAG_CONFIG.retrieval): RagRetrievalConfig {
  const input = isRecord(value) ? value : {};
  const candidateK = Math.round(finiteNumber(input.candidateK, fallback.candidateK, 1, 200));
  const topK = Math.round(finiteNumber(input.topK, fallback.topK, 1, 50));
  return {
    candidateK: Math.max(candidateK, topK),
    topK,
    minSimilarity: optionalNumber(input.minSimilarity) ?? null,
    maxChunksPerFile: Math.round(finiteNumber(input.maxChunksPerFile, fallback.maxChunksPerFile, 1, 50)),
    timeoutMs: Math.round(finiteNumber(input.timeoutMs, fallback.timeoutMs, 500, 10000)),
  };
}

export function normalizeChunking(value: unknown, fallback: RagChunkingConfig = DEFAULT_RAG_CONFIG.chunking): RagChunkingConfig {
  const input = isRecord(value) ? value : {};
  const targetTokens = Math.round(finiteNumber(input.targetTokens, fallback.targetTokens, 32, 4096));
  const overlapTokens = Math.round(finiteNumber(input.overlapTokens, fallback.overlapTokens, 0, Math.max(0, targetTokens - 1)));
  return { targetTokens, overlapTokens };
}

export function normalizeRagConfig(value: unknown): RagWorkspaceConfig {
  const input = isRecord(value) ? value : {};
  const provider = normalizeProvider(input.provider);
  const fallbackChunking = provider.kind === "local" && provider.maxInputTokens <= 512
    ? { targetTokens: 400, overlapTokens: 64 }
    : DEFAULT_RAG_CONFIG.chunking;
  return {
    version: 1,
    enabled: input.enabled === true,
    provider,
    retrieval: normalizeRetrieval(input.retrieval),
    chunking: normalizeChunking(input.chunking, fallbackChunking),
  };
}

export function ragRoot(workspaceRoot: string): string {
  return join(workspaceRoot, RAG_DIR_NAME);
}

export function ragStorageDir(workspaceRoot: string): string {
  return join(workspaceRoot, RAG_DIR_NAME, RAG_STORAGE_DIR_NAME);
}

export function ragConfigPath(workspaceRoot: string): string {
  return join(ragStorageDir(workspaceRoot), RAG_CONFIG_FILENAME);
}

export function modelSignature(provider: RagProviderConfig): string {
  const dimensions = provider.kind === "local" ? provider.dimensions : provider.dimensions ?? 0;
  const identity = [
    provider.kind,
    provider.kind === "openai" ? provider.baseUrl : "local",
    provider.model,
    String(dimensions),
    `c${RAG_CHUNKER_VERSION}`,
    `s${RAG_SCHEMA_VERSION}`,
  ].join("|");
  const slug = `${provider.kind}-${provider.model}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "model";
  const hash = createHash("sha256").update(identity).digest("hex").slice(0, 10);
  return `${slug}-${hash}`;
}

export function ragDatabasePath(workspaceRoot: string, signature: string): string {
  return join(ragStorageDir(workspaceRoot), `${signature}.sqlite`);
}

export function ragLockPath(workspaceRoot: string, signature: string): string {
  return join(ragStorageDir(workspaceRoot), `${signature}.lock`);
}

export function effectiveMinSimilarity(config: RagWorkspaceConfig): number {
  if (config.retrieval.minSimilarity !== null) return config.retrieval.minSimilarity;
  return DEFAULT_SIMILARITY_PRESETS[config.provider.id] ?? 0.5;
}

export async function readRagConfig(workspaceRoot: string): Promise<RagWorkspaceConfig> {
  try {
    const raw = await readFile(ragConfigPath(workspaceRoot), "utf8");
    return normalizeRagConfig(JSON.parse(raw));
  } catch {
    return normalizeRagConfig(undefined);
  }
}

export async function writeRagConfig(workspaceRoot: string, input: unknown): Promise<RagWorkspaceConfig> {
  const config = normalizeRagConfig(input);
  const dir = ragStorageDir(workspaceRoot);
  await mkdir(dir, { recursive: true });
  const path = ragConfigPath(workspaceRoot);
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  await rename(tmp, path);
  const gitignore = join(ragRoot(workspaceRoot), ".gitignore");
  await writeFile(gitignore, "*\n", "utf8").catch(() => undefined);
  return config;
}
