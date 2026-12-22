import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { externalFetch } from "../server-fetch.js";
import type { RagProviderConfig } from "./types.js";

export type RagEmbedKind = "query" | "passage";

export interface RagEmbedder {
  readonly provider: RagProviderConfig;
  embed(texts: string[], kind: RagEmbedKind, signal?: AbortSignal): Promise<Float32Array[]>;
}

export interface RagProviderSecrets {
  apiKey?: string;
}

function isLocalModelRequiringPrefix(model: string): boolean {
  return /e5/i.test(model);
}

export function normalizeVector(vector: number[] | Float32Array): Float32Array {
  const result = new Float32Array(vector.length);
  let norm = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const value = Number(vector[i] ?? 0);
    result[i] = Number.isFinite(value) ? value : 0;
    norm += result[i]! * result[i]!;
  }
  const length = Math.sqrt(norm);
  if (length > 0) {
    for (let i = 0; i < result.length; i += 1) result[i] = result[i]! / length;
  }
  return result;
}

export function openAiEmbeddingsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (/\/v1$/i.test(trimmed)) return `${trimmed}/embeddings`;
  if (/\/v1\/embeddings$/i.test(trimmed)) return trimmed;
  return `${trimmed}/v1/embeddings`;
}

export class OpenAiEmbedder implements RagEmbedder {
  constructor(
    readonly provider: Extract<RagProviderConfig, { kind: "openai" }>,
    private readonly secrets: RagProviderSecrets = {},
    private readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = externalFetch,
  ) {}

  async embed(texts: string[], _kind: RagEmbedKind, signal?: AbortSignal): Promise<Float32Array[]> {
    const apiKey = this.secrets.apiKey
      ?? (this.provider.apiKeyEnv ? process.env[this.provider.apiKeyEnv] : undefined);
    const response = await this.fetchImpl(openAiEmbeddingsEndpoint(this.provider.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.provider.model,
        input: texts,
        ...(this.provider.dimensions ? { dimensions: this.provider.dimensions } : {}),
      }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Embeddings provider returned ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
    }
    const payload = await response.json() as {
      data?: Array<{ embedding?: number[]; index?: number }>;
    };
    const data = Array.isArray(payload.data) ? payload.data : [];
    if (data.length !== texts.length) {
      throw new Error(`Embeddings provider returned ${data.length} vectors for ${texts.length} inputs`);
    }
    const ordered = [...data].sort((left, right) => (left.index ?? 0) - (right.index ?? 0));
    return ordered.map((entry) => {
      if (!Array.isArray(entry.embedding)) throw new Error("Embeddings provider returned an invalid vector");
      return normalizeVector(entry.embedding);
    });
  }
}

type FeatureExtractionPipeline = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ tolist(): number[][] }>;

const localPipelineCache = new Map<string, Promise<FeatureExtractionPipeline>>();

/**
 * Known integrity metadata for the bundled/default model. Transformers.js
 * caches downloads by file presence only, so an interrupted download leaves a
 * truncated ONNX file that fails later with "Protobuf parsing failed". Checking
 * size and hash before loading lets us discard that cache and download cleanly.
 */
export const DEFAULT_LOCAL_MODEL_INTEGRITY: Record<string, { file: string; size: number; sha256: string }> = {
  "Xenova/multilingual-e5-small": {
    file: "onnx/model_quantized.onnx",
    size: 118_308_185,
    sha256: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193",
  },
};

export function resolveLocalModelCacheDir(explicit?: string): string {
  const trimmed = explicit?.trim() || process.env.OPENWORK_RAG_MODEL_CACHE?.trim();
  return trimmed || join(homedir(), ".cache", "rocket", "rag-models");
}

function localModelCachePath(cacheRoot: string, model: string): string {
  return join(cacheRoot, ...model.split("/").filter(Boolean));
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolveHash, rejectHash) => {
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", rejectHash);
    stream.on("end", () => resolveHash());
  });
  return hash.digest("hex");
}

export async function ensureLocalModelCacheIntegrity(
  model: string,
  cacheRoot: string,
): Promise<{ reset: boolean }> {
  const integrity = DEFAULT_LOCAL_MODEL_INTEGRITY[model];
  if (!integrity) return { reset: false };
  const modelDir = localModelCachePath(cacheRoot, model);
  const filePath = join(modelDir, integrity.file);
  let info;
  try {
    info = await stat(filePath);
  } catch {
    return { reset: false };
  }
  let corrupt = !info.isFile() || info.size !== integrity.size;
  if (!corrupt) {
    try {
      corrupt = (await sha256File(filePath)) !== integrity.sha256;
    } catch {
      corrupt = true;
    }
  }
  if (!corrupt) return { reset: false };
  await rm(modelDir, { recursive: true, force: true }).catch(() => undefined);
  return { reset: true };
}

function isModelCacheLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /protobuf parsing failed|failed to load|invalid model|unexpected end|onnxruntime|model.*corrupt|load model/i.test(message);
}

function formatLocalModelError(model: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  if (isModelCacheLoadError(error)) {
    return new Error(
      `Falha ao carregar o modelo local de embeddings (${model}). O cache do modelo foi limpo; tente reindexar. Detalhe: ${detail}`,
    );
  }
  return new Error(`Falha ao carregar o modelo local de embeddings (${model}): ${detail}`);
}

async function loadLocalPipeline(model: string, cacheDir?: string): Promise<FeatureExtractionPipeline> {
  const cacheRoot = resolveLocalModelCacheDir(cacheDir);
  const key = `${model}\0${cacheRoot}`;
  const cached = localPipelineCache.get(key);
  if (cached) return await cached;
  const loading = (async () => {
    const moduleName = "@huggingface/transformers";
    let transformers: {
      env?: { cacheDir?: string; allowRemoteModels?: boolean };
      pipeline: (task: string, model: string, options?: Record<string, unknown>) => Promise<unknown>;
    };
    try {
      transformers = await import(moduleName) as typeof transformers;
    } catch (error) {
      throw new Error(
        `Runtime local de embeddings indisponível (@huggingface/transformers não instalado): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const allowRemote = !(process.env.OPENWORK_RAG_ALLOW_MODEL_DOWNLOAD === "0" || process.env.OPENWORK_RAG_ALLOW_MODEL_DOWNLOAD === "false");
    if (transformers.env) {
      transformers.env.cacheDir = cacheRoot;
      if (!allowRemote) transformers.env.allowRemoteModels = false;
    }
    await mkdir(cacheRoot, { recursive: true }).catch(() => undefined);
    await ensureLocalModelCacheIntegrity(model, cacheRoot);
    const create = async () => await transformers.pipeline("feature-extraction", model, { dtype: "q8" });
    try {
      return await create() as FeatureExtractionPipeline;
    } catch (error) {
      if (!allowRemote || !isModelCacheLoadError(error)) throw formatLocalModelError(model, error);
      // A corrupt/truncated cache may also slip past the size check; purge and
      // retry the download once before surfacing the failure.
      await rm(localModelCachePath(cacheRoot, model), { recursive: true, force: true }).catch(() => undefined);
      try {
        return await create() as FeatureExtractionPipeline;
      } catch (retryError) {
        throw formatLocalModelError(model, retryError);
      }
    }
  })();
  localPipelineCache.set(key, loading);
  try {
    return await loading;
  } catch (error) {
    localPipelineCache.delete(key);
    throw error;
  }
}

export class LocalEmbedder implements RagEmbedder {
  constructor(readonly provider: Extract<RagProviderConfig, { kind: "local" }>) {}

  async embed(texts: string[], kind: RagEmbedKind, signal?: AbortSignal): Promise<Float32Array[]> {
    const extractor = await loadLocalPipeline(this.provider.model, this.provider.cacheDir);
    const prefix = isLocalModelRequiringPrefix(this.provider.model) ? `${kind}: ` : "";
    const maxChars = Math.max(64, this.provider.maxInputTokens * 4);
    const inputs = texts.map((text) => `${prefix}${text.length > maxChars ? text.slice(0, maxChars) : text}`);
    if (signal?.aborted) throw new Error("Embedding request aborted");
    const output = await extractor(inputs, { pooling: "mean", normalize: true });
    const rows = output.tolist();
    return rows.map((row) => normalizeVector(row));
  }
}

export function createEmbedder(provider: RagProviderConfig, secrets: RagProviderSecrets = {}): RagEmbedder {
  if (provider.kind === "openai") return new OpenAiEmbedder(provider, secrets);
  return new LocalEmbedder(provider);
}

export function clearLocalEmbedderCacheForTests(): void {
  localPipelineCache.clear();
}
