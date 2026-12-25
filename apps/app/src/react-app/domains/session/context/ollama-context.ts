import type { ProviderConfig } from "@opencode-ai/sdk/v2/client";

import {
  buildLocalProviderModelConfig,
  OLLAMA_PROVIDER_CONFIG,
  parseOllamaVisionCapability,
} from "@/react-app/domains/settings/openai-image-extension";
import { RECOMMENDED_CONTEXT_TOKENS } from "./context-usage";

const REQUEST_TIMEOUT_MS = 3_000;
const CREATE_TIMEOUT_MS = 120_000;
const LOAD_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_TOKENS = 8_192;
const VARIANT_SUFFIX = "rocket-32k";

type ProviderModelConfig = NonNullable<ProviderConfig["models"]>[string];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function ollamaRoot(baseURL?: string | null): string {
  return (baseURL?.trim() || OLLAMA_PROVIDER_CONFIG.baseURL).replace(/\/+$/, "").replace(/\/v1$/, "");
}

/** Ollama treats a name without a tag as `:latest`. */
function sameOllamaModel(left: string, right: string): boolean {
  const full = (name: string) => (name.slice(name.lastIndexOf("/") + 1).includes(":") ? name : `${name}:latest`);
  return full(left) === full(right);
}

export type LoadedOllamaContext = {
  context: number;
  /** When Ollama would unload the model by itself; null when not informed. */
  expiresAt: number | null;
};

/** Context of a model currently in memory, from `/api/ps`. */
export function parseLoadedOllamaContext(payload: unknown, modelId: string): LoadedOllamaContext | null {
  if (!isRecord(payload) || !Array.isArray(payload.models)) return null;
  const loaded = payload.models.find((model) =>
    isRecord(model) && typeof model.name === "string" && sameOllamaModel(model.name, modelId));
  if (!isRecord(loaded)) return null;
  const context = positiveInteger(loaded.context_length);
  if (context === null) return null;
  const expiresAt = typeof loaded.expires_at === "string" ? Date.parse(loaded.expires_at) : NaN;
  return { context, expiresAt: Number.isFinite(expiresAt) ? expiresAt : null };
}

export type OllamaModelContext = {
  /** `num_ctx` saved in the model; null when it follows the Ollama default. */
  configured: number | null;
  /** Largest context the model supports. */
  maximum: number | null;
};

/** Context settings of an installed model, from `/api/show`. */
export function parseOllamaModelContext(payload: unknown): OllamaModelContext {
  if (!isRecord(payload)) return { configured: null, maximum: null };
  const info = isRecord(payload.model_info) ? payload.model_info : {};
  const maximumKey = Object.keys(info).find((key) => key.endsWith(".context_length"));
  const maximum = maximumKey ? positiveInteger(info[maximumKey]) : null;
  const match = typeof payload.parameters === "string"
    ? /^\s*num_ctx\s+(\d+)\s*$/m.exec(payload.parameters)
    : null;
  const parameter = match ? positiveInteger(Number(match[1])) : null;
  return {
    configured: parameter !== null && maximum !== null ? Math.min(parameter, maximum) : parameter,
    maximum,
  };
}

/**
 * Limit written to the engine config, which is what turns automatic
 * compaction on. Below the recommended context it stays undeclared: the fixed
 * instructions would already reach the threshold and the engine would compact
 * over and over.
 */
export function engineLimitForContext(context: number | null): { context: number; output: number } | undefined {
  if (context === null || context < RECOMMENDED_CONTEXT_TOKENS) return undefined;
  return { context, output: Math.min(MAX_RESPONSE_TOKENS, Math.floor(context / 4)) };
}

/** `qwen3:8b` becomes `qwen3:8b-rocket-32k`; `qwen3` becomes `qwen3:rocket-32k`. */
export function ollamaVariantName(modelId: string): string {
  const tagIndex = modelId.indexOf(":", modelId.lastIndexOf("/") + 1);
  const name = tagIndex >= 0 ? modelId.slice(0, tagIndex) : modelId;
  const tag = tagIndex >= 0 ? modelId.slice(tagIndex + 1) : "latest";
  return tag === "latest" ? `${name}:${VARIANT_SUFFIX}` : `${name}:${tag}-${VARIANT_SUFFIX}`;
}

async function requestOllama(
  baseURL: string | null | undefined,
  path: string,
  body?: Record<string, unknown>,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<unknown> {
  const response = await fetch(`${ollamaRoot(baseURL)}${path}`, {
    ...(body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = isRecord(payload) && typeof payload.error === "string" ? payload.error : `HTTP ${response.status}`;
    throw new Error(detail);
  }
  return payload;
}

export async function fetchOllamaModelContext(modelId: string, baseURL?: string | null): Promise<OllamaModelContext> {
  try {
    return parseOllamaModelContext(await requestOllama(baseURL, "/api/show", { model: modelId }));
  } catch {
    return { configured: null, maximum: null };
  }
}

export type OllamaContext = {
  /** Context in effect; null until the model loads when nothing is saved in it. */
  limit: number | null;
  maximum: number | null;
  /** The size is saved in the model, so Ollama's general setting does not change it. */
  saved: boolean;
};

// Ollama unloads idle models, so the last context seen stays useful. A model
// gone before its time means Ollama restarted, which is how a new size takes
// effect: the old number is then forgotten instead of raising a false warning.
const lastLoadedContext = new Map<string, LoadedOllamaContext>();

function rememberedContext(key: string): number | null {
  const last = lastLoadedContext.get(key);
  if (!last) return null;
  if (last.expiresAt !== null && Date.now() < last.expiresAt) {
    lastLoadedContext.delete(key);
    return null;
  }
  return last.context;
}

export async function fetchOllamaContext(modelId: string, baseURL?: string | null): Promise<OllamaContext> {
  const key = `${ollamaRoot(baseURL)}\n${modelId}`;
  const [loaded, model] = await Promise.all([
    requestOllama(baseURL, "/api/ps")
      .then((payload) => ({ reached: true, model: parseLoadedOllamaContext(payload, modelId) }))
      .catch(() => ({ reached: false, model: null })),
    fetchOllamaModelContext(modelId, baseURL),
  ]);
  if (loaded.model) lastLoadedContext.set(key, loaded.model);
  // Without an answer from Ollama, nothing says that the model left.
  const remembered = loaded.reached && !loaded.model
    ? rememberedContext(key)
    : lastLoadedContext.get(key)?.context ?? null;
  return {
    limit: loaded.model?.context ?? model.configured ?? remembered,
    maximum: model.maximum,
    saved: model.configured !== null,
  };
}

/**
 * Opens the model and reads the context it got. Ollama only tells the size of
 * an open model. A request without a prompt generates nothing, and it reopens
 * the model when it was open with another size.
 */
export async function measureOllamaContext(modelId: string, baseURL?: string | null): Promise<OllamaContext> {
  await requestOllama(baseURL, "/api/generate", { model: modelId, stream: false }, LOAD_TIMEOUT_MS);
  return fetchOllamaContext(modelId, baseURL);
}

/** Whether a 32K variant of the model would help and is possible. */
export function canCreateOllamaVariant(context: Pick<OllamaContext, "limit" | "maximum"> | null | undefined): boolean {
  if (!context || context.limit === null || context.limit >= RECOMMENDED_CONTEXT_TOKENS) return false;
  return context.maximum === null || context.maximum >= RECOMMENDED_CONTEXT_TOKENS;
}

export type OllamaVariant = { modelId: string; config: ProviderModelConfig };

/**
 * Creates (or refreshes) the 32K variant in Ollama. The weights are shared
 * with the original model, which is left untouched.
 */
export async function createOllamaVariant(modelId: string, baseURL?: string | null): Promise<OllamaVariant> {
  const variantId = ollamaVariantName(modelId);
  await requestOllama(baseURL, "/api/create", {
    model: variantId,
    from: modelId,
    parameters: { num_ctx: RECOMMENDED_CONTEXT_TOKENS },
    stream: false,
  }, CREATE_TIMEOUT_MS);
  const details = await requestOllama(baseURL, "/api/show", { model: variantId });
  const { configured } = parseOllamaModelContext(details);
  const limit = engineLimitForContext(configured);
  if (!limit) throw new Error(`Ollama did not apply the requested context to ${variantId}.`);
  return {
    modelId: variantId,
    config: {
      ...buildLocalProviderModelConfig({
        modelId: variantId,
        modelName: variantId,
        supportsVision: parseOllamaVisionCapability(details),
      }),
      limit,
    },
  };
}
