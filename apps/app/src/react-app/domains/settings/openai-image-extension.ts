import type { ProviderConfig } from "@opencode-ai/sdk/v2/client";

export type LocalProviderInstallInput = {
  providerId: string;
  name: string;
  baseURL: string;
  modelId: string;
  modelName: string;
  setDefault: boolean;
  supportsVision: boolean;
  /** Whisper-style speech-to-text models: input audio, output text. */
  supportsAudio?: boolean;
  /** Declared only when known; it is what enables automatic compaction. */
  limit?: { context: number; output: number };
  /**
   * Env var holding this provider's API key (server store + engine delivery).
   * Only set for flavors that need a stored credential (Whisper installs).
   */
  credentialEnvName?: string;
  /** Extra models installed in the same patch (batch); main modelId stays default. */
  extraModels?: Array<Pick<LocalProviderInstallInput, "modelId" | "modelName" | "supportsVision" | "supportsAudio" | "limit">>;
  /**
   * Editing an existing provider: replace its model set with the selected
   * ones instead of merging (so unchecked models are actually removed).
   */
  replaceModels?: boolean;
};

type ProviderModelConfig = NonNullable<ProviderConfig["models"]>[string];

export const OLLAMA_PROVIDER_CONFIG = {
  providerId: "ollama",
  name: "Ollama (local)",
  baseURL: "http://localhost:11434/v1",
  defaultModelId: "qwen2.5-coder:7b",
};

export const OPENAI_IMAGE_EXTENSION_ID = "openai-image-generation";
export const OPENAI_IMAGE_MODEL = "gpt-image-2";

/**
 * Model IDs already added to the workspace's Ollama provider block. The
 * Ollama tags endpoint is not the source of truth here: it also lists models
 * that were pulled locally but never added to Rocket.
 */
export function installedOllamaModelIds(
  providers: Array<{ id: string; models?: Record<string, unknown> | null }>,
): string[] {
  const ollama = providers.find((provider) => provider.id === OLLAMA_PROVIDER_CONFIG.providerId);
  return ollama
    ? Object.keys(ollama.models ?? {}).sort((a, b) => a.localeCompare(b))
    : [];
}

function readProperty(value: unknown, key: string) {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

export function parseOllamaVisionCapability(payload: unknown) {
  const capabilities = readProperty(payload, "capabilities");
  if (!Array.isArray(capabilities)) return false;
  return capabilities.some((capability) => typeof capability === "string" && capability.toLowerCase() === "vision");
}

export async function fetchOllamaModelSupportsVision(modelId: string, baseURL: string) {
  try {
    const response = await fetch(`${baseURL.replace(/\/v1\/?$/, "")}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelId }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return false;
    const payload: unknown = await response.json();
    return parseOllamaVisionCapability(payload);
  } catch {
    return false;
  }
}

export function buildLocalProviderModelConfig(input: Pick<LocalProviderInstallInput, "modelId" | "modelName" | "supportsVision" | "supportsAudio" | "limit">): ProviderModelConfig {
  if (input.supportsAudio) {
    return {
      name: input.modelName.trim() || input.modelId,
      attachment: false,
      modalities: {
        input: ["audio"],
        output: ["text"],
      },
    };
  }
  return {
    name: input.modelName.trim() || input.modelId,
    attachment: input.supportsVision,
    modalities: {
      input: input.supportsVision ? ["text", "image"] : ["text"],
      output: ["text"],
    },
    ...(input.limit ? { limit: input.limit } : {}),
  };
}

/** Env var name for a provider API key: `<SLUG>_API_KEY` (uppercase, safe chars). */
export function credentialEnvNameForProvider(providerId: string): string {
  const slug = providerId
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[0-9]/, "P_$&");
  return `${slug || "PROVIDER"}_API_KEY`;
}

export function buildLocalProviderConfig(input: LocalProviderInstallInput): ProviderConfig {
  const modelId = input.modelId.trim();
  const credentialEnvName = input.credentialEnvName?.trim() ?? "";
  return {
    npm: "@ai-sdk/openai-compatible",
    name: input.name,
    ...(credentialEnvName ? { env: [credentialEnvName] } : {}),
    options: { baseURL: input.baseURL },
    models: { [modelId]: buildLocalProviderModelConfig({ ...input, modelId }) },
  };
}

/**
 * Batch variant: one provider block with the main model plus `extraModels`,
 * so N models install in a single patch (one engine reload). Main modelId
 * wins on conflict and stays the default candidate.
 */
export function buildLocalProviderBatchConfig(input: LocalProviderInstallInput): ProviderConfig {
  const base = buildLocalProviderConfig(input);
  if (!input.extraModels?.length || !base.models) return base;
  const models: Record<string, ProviderModelConfig> = { ...base.models };
  for (const extra of input.extraModels) {
    const id = extra.modelId.trim();
    if (!id || id in models) continue;
    models[id] = buildLocalProviderModelConfig({
      modelId: id,
      modelName: extra.modelName,
      supportsVision: extra.supportsVision,
      supportsAudio: extra.supportsAudio,
      limit: extra.limit,
    });
  }
  return { ...base, models };
}

function isProviderRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Combine provider blocks from multiple config sources (for example the
 * user's global opencode.jsonc and the engine-global runtime config). Later
 * sources win on conflict so the runtime view can preserve newer metadata,
 * while models present in only one source are kept.
 */
export function combineLocalProviderBlocks(...sources: unknown[]): unknown {
  let combined: Record<string, unknown> | null = null;
  let combinedModels: Record<string, unknown> | null = null;
  for (const source of sources) {
    if (!isProviderRecord(source)) continue;
    combined = { ...(combined ?? {}), ...source };
    if (isProviderRecord(source.models)) {
      combinedModels = { ...(combinedModels ?? {}), ...source.models };
    }
  }
  if (!combined) return null;
  return combinedModels ? { ...combined, models: combinedModels } : combined;
}

/**
 * Merge a fresh provider block with an already-installed one so installing
 * a second model keeps the first: `patchConfig` replaces the whole provider
 * block. Fresh entries win on id conflict. Non-object input → fresh as-is.
 */
export function mergeLocalProviderBlock(existing: unknown, fresh: ProviderConfig): Record<string, unknown> {
  const existingModels = isProviderRecord(existing) && isProviderRecord(existing.models)
    ? existing.models
    : null;
  if (existingModels === null) return fresh;
  return { ...fresh, models: { ...existingModels, ...(fresh.models ?? {}) } };
}

/**
 * Editing variant: keep the metadata (modalities, attachment, options) of
 * models that already existed, add fresh entries for newly selected models,
 * and drop everything the user unchecked. Model IDs the form did not touch
 * must not silently lose vision/audio capabilities.
 */
export function replaceLocalProviderBlock(
  existing: unknown,
  fresh: ProviderConfig,
  keepModelIds: readonly string[],
): Record<string, unknown> {
  const existingModels = isProviderRecord(existing) && isProviderRecord(existing.models)
    ? existing.models
    : {};
  const models: Record<string, unknown> = { ...existingModels };
  for (const [id, model] of Object.entries(fresh.models ?? {})) {
    if (!(id in models)) models[id] = model;
  }
  const keep = new Set(keepModelIds.map((id) => id.trim()).filter(Boolean));
  return {
    ...fresh,
    models: Object.fromEntries(Object.entries(models).filter(([id]) => keep.has(id))),
  };
}
