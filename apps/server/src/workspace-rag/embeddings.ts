import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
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

type FeatureExtractionPipeline = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ tolist(): number[][]; dispose?: () => void }>;

/**
 * Runs the ONNX model inside a dedicated worker thread. The desktop embeds
 * the OpenWork server in the Electron main process; running ONNX Runtime there
 * blocks the UI and lets a large tensor allocation crash the whole app. The
 * worker also runs one text at a time with the CPU memory arena disabled, so
 * native memory stays bounded during long index runs.
 */
const LOCAL_EMBED_WORKER_SCRIPT = String.raw`
(async () => {
  const { parentPort, workerData } = await import("node:worker_threads");
  const transformers = await import(workerData.transformersUrl);
  if (transformers.env) {
    transformers.env.cacheDir = workerData.cacheDir;
    transformers.env.allowRemoteModels = workerData.allowRemote;
  }
  let session = null;
  let sessionPromise = null;

  async function getSession() {
    if (session) return session;
    if (!sessionPromise) {
      sessionPromise = (async () => {
        const tokenizer = await transformers.AutoTokenizer.from_pretrained(workerData.model);
        const model = await transformers.AutoModel.from_pretrained(workerData.model, {
          dtype: "q8",
          session_options: {
            enableCpuMemArena: false,
            enableMemPattern: false,
            intraOpNumThreads: 1,
            interOpNumThreads: 1,
          },
        });
        session = { tokenizer, model };
        return session;
      })().catch((error) => {
        sessionPromise = null;
        throw error;
      });
    }
    return await sessionPromise;
  }

  function disposeAll(value) {
    if (!value || typeof value !== "object") return;
    const seen = new Set();
    for (const entry of Object.values(value)) {
      if (!entry || typeof entry.dispose !== "function" || seen.has(entry)) continue;
      seen.add(entry);
      try { entry.dispose(); } catch {}
    }
  }

  async function embedOne(rawText) {
    const { tokenizer, model } = await getSession();
    const inputs = await tokenizer([rawText], {
      padding: true,
      truncation: true,
      max_length: workerData.maxInputTokens,
    });
    let outputs;
    try {
      outputs = await model(inputs);
      const hidden = outputs.last_hidden_state ?? outputs.logits ?? outputs.token_embeddings;
      const data = hidden.data;
      const dims = hidden.dims;
      const dim = dims[dims.length - 1];
      const seq = dims[dims.length - 2];
      const mask = inputs.attention_mask && inputs.attention_mask.data;
      const sum = new Float32Array(dim);
      let count = 0;
      for (let token = 0; token < seq; token += 1) {
        if (mask && Number(mask[token]) === 0) continue;
        count += 1;
        const offset = token * dim;
        for (let d = 0; d < dim; d += 1) sum[d] += data[offset + d];
      }
      if (count === 0) count = 1;
      let norm = 0;
      for (let d = 0; d < dim; d += 1) {
        sum[d] /= count;
        norm += sum[d] * sum[d];
      }
      const length = Math.sqrt(norm);
      if (length > 0) for (let d = 0; d < dim; d += 1) sum[d] /= length;
      return Array.from(sum);
    } finally {
      if (outputs) disposeAll(outputs);
      disposeAll(inputs);
    }
  }

  parentPort.on("message", async (message) => {
    if (!message || message.type !== "embed") return;
    try {
      const vectors = [];
      for (const text of message.texts) vectors.push(await embedOne(text));
      parentPort.postMessage({ id: message.id, ok: true, vectors });
    } catch (error) {
      parentPort.postMessage({
        id: message.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
})();
`;

function resolveTransformersModuleUrl(): string {
  const resolver = (import.meta as unknown as { resolve?: (specifier: string) => string }).resolve;
  if (typeof resolver === "function") {
    try {
      return resolver.call(import.meta, "@huggingface/transformers");
    } catch {
      // Fall through to require.resolve.
    }
  }
  return pathToFileURL(createRequire(import.meta.url).resolve("@huggingface/transformers")).href;
}

type WorkerTask = {
  texts: string[];
  kind: RagEmbedKind;
  resolve: (vectors: number[][]) => void;
  reject: (error: Error) => void;
};

type WorkerPending = {
  task: WorkerTask;
  resolve: (vectors: number[][]) => void;
  reject: (error: Error) => void;
};

class LocalWorkerClient {
  private worker: Worker | null = null;
  private readonly queue: WorkerTask[] = [];
  private processing = false;
  private nextId = 1;
  private readonly pending = new Map<number, WorkerPending>();
  private readonly ready: Promise<void>;

  constructor(
    private readonly options: {
      model: string;
      cacheDir: string;
      maxInputTokens: number;
      allowRemote: boolean;
      transformersUrl: string;
    },
  ) {
    this.ready = ensureLocalModelCacheIntegrity(options.model, options.cacheDir).then(() => undefined);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(LOCAL_EMBED_WORKER_SCRIPT, {
      eval: true,
      workerData: {
        transformersUrl: this.options.transformersUrl,
        model: this.options.model,
        cacheDir: this.options.cacheDir,
        maxInputTokens: this.options.maxInputTokens,
        allowRemote: this.options.allowRemote,
      },
      resourceLimits: { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64 },
    });
    worker.on("message", (message: unknown) => {
      if (!message || typeof message !== "object") return;
      const record = message as { id?: number; ok?: boolean; vectors?: number[][]; error?: string };
      const id = typeof record.id === "number" ? record.id : -1;
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (record.ok && Array.isArray(record.vectors)) pending.resolve(record.vectors);
      else pending.reject(new Error(record.error || "Falha no worker de embeddings locais"));
    });
    const failAll = (error: Error) => {
      if (this.worker === worker) this.worker = null;
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
    };
    worker.on("error", (error) => failAll(error instanceof Error ? error : new Error(String(error))));
    worker.on("exit", (code) => {
      if (this.worker !== worker) return;
      if (code !== 0 || this.pending.size > 0) {
        failAll(new Error(`Worker de embeddings locais encerrou inesperadamente (código ${code})`));
      } else {
        this.worker = null;
      }
    });
    // Call unref after registering listeners: attaching a message listener
    // refs the worker port again and would keep short-lived processes alive.
    worker.unref?.();
    this.worker = worker;
    return worker;
  }

  async embedSingle(text: string, kind: RagEmbedKind): Promise<number[]> {
    await this.ready;
    const vectors = await new Promise<number[][]>((resolveTask, rejectTask) => {
      const task: WorkerTask = {
        texts: [text],
        kind,
        resolve: resolveTask,
        reject: rejectTask,
      };
      if (kind === "query") this.queue.unshift(task);
      else this.queue.push(task);
      void this.processQueue();
    });
    return vectors[0] ?? [];
  }

  private async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const task = this.queue.shift()!;
        try {
          const vectors = await this.send(task);
          task.resolve(vectors);
        } catch (error) {
          task.reject(error instanceof Error ? error : new Error(String(error)));
        }
      }
    } finally {
      this.processing = false;
    }
  }

  private send(task: WorkerTask): Promise<number[][]> {
    return new Promise<number[][]>((resolveTask, rejectTask) => {
      let worker: Worker;
      try {
        worker = this.ensureWorker();
      } catch (error) {
        rejectTask(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const id = this.nextId;
      this.nextId += 1;
      this.pending.set(id, { task, resolve: resolveTask, reject: rejectTask });
      try {
        worker.postMessage({ id, type: "embed", texts: task.texts });
      } catch (error) {
        this.pending.delete(id);
        rejectTask(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}

const localWorkerClients = new Map<string, LocalWorkerClient>();

function localWorkerClient(provider: Extract<RagProviderConfig, { kind: "local" }>): LocalWorkerClient {
  const cacheDir = resolveLocalModelCacheDir(provider.cacheDir);
  const allowRemote = !(process.env.OPENWORK_RAG_ALLOW_MODEL_DOWNLOAD === "0" || process.env.OPENWORK_RAG_ALLOW_MODEL_DOWNLOAD === "false");
  const transformersUrl = resolveTransformersModuleUrl();
  const key = [provider.model, cacheDir, provider.maxInputTokens, allowRemote ? "remote" : "local", transformersUrl].join("\0");
  let client = localWorkerClients.get(key);
  if (!client) {
    client = new LocalWorkerClient({
      model: provider.model,
      cacheDir,
      maxInputTokens: provider.maxInputTokens,
      allowRemote,
      transformersUrl,
    });
    localWorkerClients.set(key, client);
  }
  return client;
}

/**
 * In-process fallback used only when worker threads are unavailable. Keeps
 * memory bounded with the same arena settings and single-text calls.
 */
async function loadLocalPipeline(model: string, cacheDir?: string): Promise<FeatureExtractionPipeline> {
  const cacheRoot = resolveLocalModelCacheDir(cacheDir);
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
  try {
    return await transformers.pipeline("feature-extraction", model, {
      dtype: "q8",
      session_options: {
        enableCpuMemArena: false,
        enableMemPattern: false,
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
      },
    }) as FeatureExtractionPipeline;
  } catch (error) {
    throw formatLocalModelError(model, error);
  }
}

export class LocalEmbedder implements RagEmbedder {
  constructor(readonly provider: Extract<RagProviderConfig, { kind: "local" }>) {}

  async embed(texts: string[], kind: RagEmbedKind, signal?: AbortSignal): Promise<Float32Array[]> {
    const prefix = isLocalModelRequiringPrefix(this.provider.model) ? `${kind}: ` : "";
    const maxChars = Math.max(64, this.provider.maxInputTokens * 4);
    const inputs = texts.map((text) => `${prefix}${text.length > maxChars ? text.slice(0, maxChars) : text}`);
    const client = localWorkerClient(this.provider);
    const vectors: Float32Array[] = [];
    for (const input of inputs) {
      if (signal?.aborted) throw new Error("Embedding request aborted");
      try {
        const row = await client.embedSingle(input, kind);
        vectors.push(normalizeVector(row));
      } catch (error) {
        const allowRemote = !(process.env.OPENWORK_RAG_ALLOW_MODEL_DOWNLOAD === "0" || process.env.OPENWORK_RAG_ALLOW_MODEL_DOWNLOAD === "false");
        if (!allowRemote || !isModelCacheLoadError(error)) throw formatLocalModelError(this.provider.model, error);
        // Corrupt cache that slipped past the initial check: purge and retry once.
        await rm(localModelCachePath(resolveLocalModelCacheDir(this.provider.cacheDir), this.provider.model), {
          recursive: true,
          force: true,
        }).catch(() => undefined);
        try {
          const row = await client.embedSingle(input, kind);
          vectors.push(normalizeVector(row));
        } catch (retryError) {
          throw formatLocalModelError(this.provider.model, retryError);
        }
      }
    }
    return vectors;
  }
}

export function createEmbedder(provider: RagProviderConfig, secrets: RagProviderSecrets = {}): RagEmbedder {
  if (provider.kind === "openai") return new OpenAiEmbedder(provider, secrets);
  return new LocalEmbedder(provider);
}

export function clearLocalEmbedderCacheForTests(): void {
  localWorkerClients.clear();
}
