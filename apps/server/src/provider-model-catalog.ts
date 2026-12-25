import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { serverRocketPaths, type RocketPaths } from "./rocket-paths.js";

/**
 * OpenAI-compatible providers can rename or re-alias their models without the
 * local `opencode.json` changing. The engine serves the catalog it was started
 * with, so chats keep pointing at removed IDs and fail with "Model not found".
 *
 * This module reads the provider's live `/models` endpoint (with the credential
 * the engine already uses) and converts it into the provider `models` block the
 * runtime config expects.
 */

export type ProviderCatalogModel = {
  id: string;
  name: string;
  vision?: boolean;
  context?: number;
  output?: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function readPositiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function readModelId(entry: unknown): string | null {
  if (typeof entry === "string") return readString(entry);
  if (!isRecord(entry)) return null;
  for (const key of ["id", "model", "model_name"]) {
    const value = readString(entry[key]);
    if (value) return value;
  }
  return null;
}

function readModelVision(entry: Record<string, unknown>): boolean {
  const info = isRecord(entry.info) ? entry.info : null;
  const meta = isRecord(info?.meta) ? info.meta : null;
  const capabilities = isRecord(meta?.capabilities) ? meta.capabilities : null;
  if (capabilities?.vision === true) return true;
  // Ollama-style capability arrays.
  if (Array.isArray(entry.capabilities)) {
    return entry.capabilities.some(
      (capability) => typeof capability === "string" && capability.toLowerCase() === "vision",
    );
  }
  return false;
}

function readModelLimit(entry: Record<string, unknown>) {
  const limit = isRecord(entry.limit) ? entry.limit : null;
  return {
    context: readPositiveInteger(entry.max_input_tokens)
      ?? readPositiveInteger(limit?.context),
    output: readPositiveInteger(entry.max_output_tokens)
      ?? readPositiveInteger(limit?.output),
  };
}

export function normalizeProviderModelList(payload: unknown): ProviderCatalogModel[] {
  const entries = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.data)
      ? payload.data
      : isRecord(payload) && Array.isArray(payload.models)
        ? payload.models
        : [];
  const seen = new Set<string>();
  const models: ProviderCatalogModel[] = [];
  for (const entry of entries) {
    const id = readModelId(entry);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const record = isRecord(entry) ? entry : null;
    const name = record
      ? readString(record.display_name) ?? readString(record.name) ?? id
      : id;
    const { context, output } = record ? readModelLimit(record) : { context: undefined, output: undefined };
    models.push({
      id,
      name,
      ...(record && readModelVision(record) ? { vision: true } : {}),
      ...(context ? { context } : {}),
      ...(output ? { output } : {}),
    });
  }
  return models;
}

export function normalizeProviderBaseURL(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return trimmed;
  } catch {
    return null;
  }
}

export async function fetchProviderModelCatalog(input: {
  baseURL: string;
  apiKey?: string | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<ProviderCatalogModel[]> {
  const normalized = normalizeProviderBaseURL(input.baseURL);
  if (!normalized) throw new Error("invalid-url");
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = (input.apiKey ?? "").trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const response = await fetchImpl(`${normalized}/models`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const error = new Error(`http-${response.status}`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const payload: unknown = await response.json().catch(() => null);
  return normalizeProviderModelList(payload);
}

/** The engine reserves this much for the answer when no output limit is set. */
const ENGINE_MAX_OUTPUT_TOKENS = 32_000;

/**
 * The engine takes both numbers or none, and reads context 0 as unknown. An
 * unknown context is never guessed from the response size: it would raise
 * false warnings and compact the conversation over and over. A missing output
 * leaves most of the context for the conversation, for the same reason.
 */
function buildModelLimit(model: ProviderCatalogModel): { context: number; output: number } | undefined {
  if (model.context) {
    const output = model.output ?? Math.min(ENGINE_MAX_OUTPUT_TOKENS, Math.floor(model.context / 4));
    return { context: model.context, output };
  }
  return model.output ? { context: 0, output: model.output } : undefined;
}

/** Whether an earlier version stored the response size as the context. */
function hasGuessedContext(limit: unknown, model: ProviderCatalogModel): boolean {
  return !model.context && model.output !== undefined && isRecord(limit)
    && limit.context === model.output && limit.output === model.output;
}

/**
 * Replace a provider's configured models with the live catalog. Existing model
 * entries keep their metadata (capabilities, limits), while aliases the server
 * no longer serves disappear so the picker cannot offer a dead ID.
 */
export function buildProviderModelsConfig(
  remoteModels: ProviderCatalogModel[],
  existingModels: unknown,
): Record<string, unknown> {
  const existing: Record<string, unknown> = isRecord(existingModels) ? existingModels : {};
  const models: Record<string, unknown> = {};
  for (const model of remoteModels) {
    const rawPrevious = existing[model.id];
    const previous = isRecord(rawPrevious) ? rawPrevious : null;
    if (previous) {
      models[model.id] = {
        ...previous,
        ...(hasGuessedContext(previous.limit, model) ? { limit: buildModelLimit(model) } : {}),
        name: model.name || readString(previous.name) || model.id,
      };
      continue;
    }
    const vision = model.vision === true;
    const limit = buildModelLimit(model);
    models[model.id] = {
      name: model.name || model.id,
      attachment: vision,
      modalities: {
        input: vision ? ["text", "image"] : ["text"],
        output: ["text"],
      },
      ...(limit ? { limit } : {}),
    };
  }
  return models;
}

/**
 * Read the credential the Rocket engine already stores for this provider. Only
 * the engine data folder of Rocket is read (`<engine.data>/opencode/auth.json`).
 */
export async function readEngineProviderApiKey(
  providerId: string,
  paths: RocketPaths = serverRocketPaths(),
): Promise<string> {
  for (const dataDir of [join(paths.engine.data, "opencode")]) {
    try {
      const raw = await readFile(join(dataDir, "auth.json"), "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) continue;
      const entry = parsed[providerId];
      if (!isRecord(entry)) continue;
      if (entry.type === "api") {
        const key = readString(entry.key);
        if (key) return key;
      }
      if (entry.type === "oauth") {
        const token = readString(entry.access) ?? readString(entry.refresh);
        if (token) return token;
      }
    } catch {
      // Missing or unreadable auth files are expected for keyless providers.
    }
  }
  return "";
}
