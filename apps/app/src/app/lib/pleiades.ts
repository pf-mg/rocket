import type { ProviderConfig } from "@opencode-ai/sdk/v2/client";

import { DenApiError } from "./den";
import { desktopFetchViaMain } from "./desktop";
import { isDesktopRuntime } from "./runtime-env";

/**
 * Cliente do contrato Pleiades (servidor institucional, Etapa 1).
 *
 * Endereços reais: `GET /v1/app-version` (discriminação), `GET /models`
 * (descoberta, exige chave de aplicação com escopo `models:read`),
 * `POST /v1/chat/completions` (inferência, via engine OpenAI-compatible).
 *
 * Camada isolada: o Rocket fala com o Pleiades pelos mesmos pontos de
 * configuração do Den (bootstrap `baseUrl`/`apiBaseUrl`, `VITE_DEN_*`).
 *
 * Reuso upstream (regra dos 60%):
 * - `DenApiError` — mesmo shape de erro do Den (`status`, `code`, `details`).
 * - Transporte de inferência — engine OpenCode via provider OpenAI-compatible
 *   (mesmo caminho de Ollama/LM Studio/vLLM); streaming, cancelamento e erros
 *   de execução fluem pela engine existente, sem superfície nova aqui.
 * - `resolveDenBaseUrls` NÃO é reutilizado de propósito: ele inventa
 *   `api.<host>` para a cloud, o que quebraria um Pleiades same-origin. O
 *   Pleiades exige `apiBaseUrl` explícito ou usa o próprio `baseUrl`.
 */
export const PLEIADES_PROVIDER_ID = "pleiades";
export const PLEIADES_PROVIDER_NAME = "Pleiades (institucional)";
export const PLEIADES_APP_VERSION_PATH = "/v1/app-version";
export const PLEIADES_HEALTH_PATH = "/health";
export const PLEIADES_MODELS_PATH = "/models";
export const PLEIADES_OPENAI_COMPATIBLE_SUFFIX = "/v1";
export const PLEIADES_DEFAULT_TIMEOUT_MS = 12_000;
export const PLEIADES_ORG_HEADER = "x-openwork-org-id";

const PLEIADES_SESSION_TERMINATION_CODES = new Set([
  "unauthorized",
  "invalid_session",
  "session_expired",
  "session_revoked",
  "session_not_found",
  "invalid_token",
  "token_expired",
  "token_revoked",
]);

export type PleiadesSettings = {
  baseUrl: string;
  apiBaseUrl?: string | null;
  token?: string | null;
  organizationId?: string | null;
};

export type PleiadesBaseUrls = {
  baseUrl: string;
  apiBaseUrl: string;
};

export type PleiadesAppVersion = {
  server: "pleiades";
  version: string;
  minSupportedDesktop?: string;
};

export type PleiadesModelSummary = {
  id: string;
  name: string;
};

export type PleiadesStatus =
  | "connected"
  | "unreachable"
  | "not-pleiades"
  | "unauthorized";

export type PleiadesFetchImpl = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

function isHttpAllowedHostname(hostnameRaw: string | null | undefined): boolean {
  const raw = (hostnameRaw ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!raw) return false;
  if (raw === "localhost" || raw === "::1" || raw === "0.0.0.0") return true;
  if (raw.startsWith("127.")) return true;
  // RFC 1918 + link-local: intranet institucional costuma rodar em HTTP puro.
  const v4 = raw.split(".");
  if (v4.length === 4 && v4.every((part) => /^\d{1,3}$/.test(part))) {
    const nums = v4.map(Number);
    if (nums.every((n) => n >= 0 && n <= 255)) {
      if (nums[0] === 10) return true;
      if (nums[0] === 192 && nums[1] === 168) return true;
      if (nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31) return true;
      if (nums[0] === 169 && nums[1] === 254) return true;
    }
  }
  if (
    raw.endsWith(".local") ||
    raw.endsWith(".localhost") ||
    raw.endsWith(".internal") ||
    raw.endsWith(".intranet") ||
    raw.endsWith(".lan") ||
    raw.endsWith(".home.arpa")
  ) {
    return true;
  }
  // Hostname de intranet sem domínio (ex.: http://pleiades:8000).
  if (!raw.includes(".") && !raw.includes(":") && /^[a-z0-9-]+$/.test(raw)) return true;
  return false;
}

function normalizeOrigin(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "https:") {
      return trimmed;
    }
    if (url.protocol === "http:" && isHttpAllowedHostname(url.hostname)) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolve as bases do Pleiades sem inventar `api.<host>`: usa `apiBaseUrl`
 * explícito quando presente, senão o próprio `baseUrl` (same-origin).
 */
export function resolvePleiadesBaseUrls(settings: PleiadesSettings): PleiadesBaseUrls | null {
  const baseUrl = normalizeOrigin(settings.baseUrl);
  if (!baseUrl) return null;
  return {
    baseUrl,
    apiBaseUrl: normalizeOrigin(settings.apiBaseUrl) ?? baseUrl,
  };
}

/** Base OpenAI-compatible do Pleiades para `options.baseURL` da engine. */
export function pleiadesInferenceBaseURL(apiBaseUrl: string): string {
  return `${apiBaseUrl.replace(/\/+$/, "")}${PLEIADES_OPENAI_COMPATIBLE_SUFFIX}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Guarda de discriminação: distingue Pleiades de Den pelo payload. */
export function isPleiadesAppVersion(payload: unknown): payload is PleiadesAppVersion {
  if (!isRecord(payload)) return false;
  if (payload["server"] !== "pleiades") return false;
  return typeof payload["version"] === "string" && payload["version"].trim().length > 0;
}

/**
 * Guarda do endpoint leve `GET /health` do pleiades-server real
 * (`{"ok":true,"component":"pleiades-server","version":"0.1.0"}`).
 */
export function isPleiadesHealthPayload(payload: unknown): payload is PleiadesAppVersion {
  if (!isRecord(payload)) return false;
  const component = payload["component"];
  if (typeof component !== "string" || !component.toLowerCase().includes("pleiades")) return false;
  const version = payload["version"];
  if (typeof version !== "string" || !version.trim()) return false;
  const ok = payload["ok"];
  if (ok !== undefined && ok !== true && ok !== "true") return false;
  return true;
}

function normalizePleiadesVersionPayload(payload: unknown): PleiadesAppVersion | null {
  if (isPleiadesAppVersion(payload)) return payload;
  if (!isRecord(payload)) return null;
  if (isPleiadesHealthPayload(payload)) {
    const version = String(payload["version"]).trim();
    return { server: "pleiades", version };
  }
  return null;
}

function readModelId(entry: unknown): string | null {
  if (!isRecord(entry)) return null;
  for (const key of ["id", "model", "model_name"]) {
    const value = entry[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function readModelName(entry: Record<string, unknown>, id: string): string {
  for (const key of ["display_name", "name"]) {
    const value = entry[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return id;
}

/**
 * Normaliza a lista de modelos do shape real do Pleiades
 * (`{data:[{model, display_name, ...}]}`), tolerando `id`/`name` (dialeto
 * OpenAI) e o shape `{models:[...]}` legado. Payload inválido resulta em
 * lista vazia (caminho de fallback), nunca throw.
 */
export function normalizePleiadesModels(payload: unknown): PleiadesModelSummary[] {
  if (!isRecord(payload)) return [];
  const raw = payload["models"];
  const list = Array.isArray(raw) ? raw : Array.isArray(payload["data"]) ? payload["data"] : null;
  if (!list) return [];
  const models: PleiadesModelSummary[] = [];
  for (const entry of list) {
    const id = readModelId(entry);
    if (!id) continue;
    models.push({ id, name: isRecord(entry) ? readModelName(entry, id) : id });
  }
  return models;
}

type PleiadesModelConfig = NonNullable<ProviderConfig["models"]>[string];

/**
 * Compõe o `ProviderConfig` da engine para o Pleiades, espelhando
 * `buildLocalProviderConfig` (Ollama): npm OpenAI-compatible + baseURL.
 */
export function buildPleiadesProviderConfig(input: {
  baseURL: string;
  models: PleiadesModelSummary[];
  name?: string;
}): ProviderConfig {
  const models: Record<string, PleiadesModelConfig> = {};
  for (const model of input.models) {
    models[model.id] = {
      name: model.name,
      attachment: false,
      modalities: { input: ["text"], output: ["text"] },
    };
  }
  return {
    npm: "@ai-sdk/openai-compatible",
    name: input.name?.trim() || PLEIADES_PROVIDER_NAME,
    options: { baseURL: input.baseURL },
    models,
  };
}

function readErrorPayload(payload: unknown): { code: string; message: string; details?: unknown } {
  if (!isRecord(payload)) {
    return { code: "request_failed", message: "Request failed." };
  }
  const code = typeof payload["error"] === "string" ? payload["error"] : "request_failed";
  const message =
    typeof payload["message"] === "string" && payload["message"].trim().length > 0
      ? payload["message"]
      : `Request failed with ${code}.`;
  const details = "details" in payload ? payload["details"] : undefined;
  return { code, message, details };
}

function isLoopbackPleiadesUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "::1" || host.startsWith("127.");
  } catch {
    return false;
  }
}

/**
 * Transporte padrão. No desktop, chamadas a hosts não-loopback passam pelo
 * processo principal do Electron (`net.fetch`), que valida o certificado do
 * Pleiades contra o repositório de confiança do sistema operacional. O
 * `fetch` do renderer fica só para loopback e para a web.
 */
export function defaultPleiadesFetch(url: string, timeoutMs: number): PleiadesFetchImpl {
  if (isDesktopRuntime() && !isLoopbackPleiadesUrl(url)) {
    return (input, init) => desktopFetchViaMain(input, init, timeoutMs);
  }
  return (input, init) => globalThis.fetch(input, init);
}

export async function pleiadesRequestJson<T>(
  baseUrls: PleiadesBaseUrls,
  path: string,
  options: {
    method?: string;
    token?: string | null;
    organizationId?: string | null;
    body?: unknown;
    timeoutMs?: number;
    fetchImpl?: PleiadesFetchImpl;
  } = {},
): Promise<T> {
  const url = `${baseUrls.apiBaseUrl.replace(/\/+$/, "")}${path}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = (options.token ?? "").trim();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const organizationId = (options.organizationId ?? "").trim();
  if (organizationId) headers[PLEIADES_ORG_HEADER] = organizationId;
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const timeoutMs = options.timeoutMs ?? PLEIADES_DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? defaultPleiadesFetch(url, timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: options.method ?? "GET",
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new DenApiError(0, "network_unreachable", "Could not reach the Pleiades server.");
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = readErrorPayload(payload);
    throw new DenApiError(response.status, error.code, error.message, error.details);
  }
  return payload as T;
}

/** Classifica um erro de chamada Pleiades no estado observável do Rocket. */
export function getPleiadesStatus(error: unknown): PleiadesStatus {
  if (!(error instanceof DenApiError)) return "unreachable";
  if (error.status === 401 && PLEIADES_SESSION_TERMINATION_CODES.has(error.code)) {
    return "unauthorized";
  }
  if (error.status === 404) return "not-pleiades";
  if (error.status === 0) return "unreachable";
  return "unreachable";
}

/**
 * Sonda `GET /v1/app-version` com fallback para `GET /health` e discrimina
 * Pleiades vs outro servidor. Retorna `null` quando a origem não é Pleiades
 * (fallback local preservado).
 */
export async function checkPleiadesServer(
  baseUrls: PleiadesBaseUrls,
  options: {
    token?: string | null;
    organizationId?: string | null;
    fetchImpl?: PleiadesFetchImpl;
  } = {},
): Promise<PleiadesAppVersion | null> {
  let appVersionPayload: unknown = null;
  let sawAppVersionResponse = false;
  try {
    appVersionPayload = await pleiadesRequestJson<unknown>(baseUrls, PLEIADES_APP_VERSION_PATH, options);
    sawAppVersionResponse = true;
  } catch (error) {
    // 404/versão ausente no server real: tenta /health antes de desistir.
    // Erro de rede (status 0) ou 401 propaga para o chamador mapear como
    // inalcançável/não autorizado.
    if (error instanceof DenApiError && error.status !== 404) throw error;
  }
  if (sawAppVersionResponse) {
    const normalized = normalizePleiadesVersionPayload(appVersionPayload);
    if (normalized) return normalized;
    // Respondeu mas não é Pleiades: ainda tenta /health para não confundir um
    // pleiades-server antigo que só expõe o health check.
  }
  const healthPayload = await pleiadesRequestJson<unknown>(baseUrls, PLEIADES_HEALTH_PATH, options);
  return normalizePleiadesVersionPayload(healthPayload);
}
