import { resolveProviderHostAddresses as resolveProviderHostAddressesViaDesktop } from "./desktop";

/**
 * Proveniência do modelo em uso.
 *
 * O Rocket é local-first, então a interface só precisa "acender" quando a
 * inferência sai da máquina. Três estados são necessários porque o Pleiades é
 * remoto, mas institucional: ele não deve receber o mesmo tratamento visual de
 * um provedor de nuvem externa.
 *
 * A classificação usa o id do provedor e o endpoint configurado, nunca o nome
 * de exibição. Endpoint público desconhecido cai em `external` por padrão
 * seguro: na dúvida, o dado não é tratado como local.
 */
export type ProviderOrigin = "local" | "institutional" | "external";

export type ProviderOriginInput = {
  providerId: string;
  providerName?: string | null;
  baseUrl?: string | null;
};

const LOCAL_PROVIDER_IDS = new Set([
  "ollama",
  "lmstudio",
  "lm-studio",
  "llamacpp",
  "llama.cpp",
  "vllm",
  "local",
  "localai",
  "jan",
  "koboldcpp",
  "oobabooga",
  "text-generation-webui",
]);

const INSTITUTIONAL_PROVIDER_IDS = new Set(["pleiades"]);

// Provedores comerciais conhecidos continuam externos mesmo quando o endpoint
// configurado é local: um gateway em `localhost` pode apenas encaminhar os
// dados para fora da instituição. IDs customizados com endpoint local continuam
// sendo tratados como locais.
const EXTERNAL_PROVIDER_IDS = new Set([
  "openai",
  "anthropic",
  "google",
  "google-vertex",
  "vertex",
  "azure",
  "openrouter",
  "deepseek",
  "groq",
  "mistral",
  "xai",
  "cerebras",
  "togetherai",
  "together",
  "fireworks",
  "cohere",
  "perplexity",
  "github-copilot",
  "amazon-bedrock",
  "bedrock",
  "moonshot",
  "zhipu",
  "qwen",
  "alibaba",
  "nebius",
  "hyperbolic",
  "sambanova",
  "nvidia",
  "helicone",
  "requesty",
  "opencode",
]);

const LOCAL_HOSTNAMES = new Set([
  "localhost",
  "0.0.0.0",
  "::1",
  "[::1]",
  "host.docker.internal",
]);

const INSTITUTIONAL_HOST_SUFFIXES = [
  ".internal",
  ".intranet",
  ".lan",
  ".local",
  ".localhost",
  ".localdomain",
  ".home.arpa",
  ".corp",
  ".svc",
  ".cluster.local",
];

function normalizeProviderId(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function parseHostname(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed.includes("://") ? trimmed : `http://${trimmed}`);
    return url.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return null;
  }
}

function isLoopbackOrLocalHost(hostname: string): boolean {
  if (LOCAL_HOSTNAMES.has(hostname)) return true;
  if (hostname.endsWith(".localhost")) return true;
  if (hostname === "127.0.0.1" || hostname.startsWith("127.")) return true;
  return false;
}

function parseIpv4(hostname: string): number[] | null {
  const parts = hostname.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return null;
  const octets = parts.map(Number);
  return octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null;
}

function isPrivateIpv4(hostname: string): boolean {
  const octets = parseIpv4(hostname);
  if (!octets) return false;
  const [a, b, c] = octets;
  return a === 0
    || a === 10
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 192 && b === 88 && c === 99)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
    || a >= 224;
}

function isPrivateIpv6(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized === "::" || normalized === "::1") return true;
  const mapped = normalized.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateIpv4(mapped[1] ?? "");
  return /^f[cd][0-9a-f]{2}:/i.test(normalized)
    || /^(?:fe[89ab][0-9a-f]|fec[0-9a-f]):/i.test(normalized)
    || /^ff[0-9a-f]{2}:/i.test(normalized);
}

function isIpLiteral(hostname: string): boolean {
  return parseIpv4(hostname) !== null
    || /^\d+(?:\.\d+)*$/.test(hostname)
    || hostname.includes(":");
}

function isInstitutionalHostname(hostname: string): boolean {
  if (INSTITUTIONAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;
  // Hostname de intranet sem domínio (ex.: http://pleiades:8000). DNS público
  // normalmente exige um ponto; um rótulo único é tratado como rede interna.
  return !hostname.includes(".") && !hostname.includes(":") && /^[a-z0-9-]+$/.test(hostname);
}

function originFromKnownHostname(hostname: string): ProviderOrigin | null {
  if (isLoopbackOrLocalHost(hostname)) return "local";
  if (isPrivateIpv4(hostname) || isPrivateIpv6(hostname)) return "institutional";
  if (isInstitutionalHostname(hostname)) return "institutional";
  return null;
}

function originFromBaseUrl(baseUrl: string | null | undefined): ProviderOrigin | null {
  const hostname = parseHostname(baseUrl);
  if (!hostname) return null;
  return originFromKnownHostname(hostname) ?? "external";
}

/**
 * Resolve a origem de um provedor combinando id e endpoint. IDs institucionais,
 * gerenciados pela nuvem e comerciais conhecidos têm prioridade; para os demais
 * (inclusive provedores customizados), o endpoint configurado decide.
 *
 * Exceções deliberadas:
 * - `pleiades` é sempre institucional (é o serviço da própria instituição).
 * - chaves gerenciadas pela nuvem (`lpr_*`, `openwork`) e provedores comerciais
 *   conhecidos são sempre externos: o gateway pode até rodar localmente, mas o
 *   destino da inferência não é local.
 */
function fixedProviderOriginById(providerId: string): ProviderOrigin | null {
  if (INSTITUTIONAL_PROVIDER_IDS.has(providerId)) return "institutional";
  if (providerId.startsWith("lpr_") || providerId === "openwork") return "external";
  if (EXTERNAL_PROVIDER_IDS.has(providerId)) return "external";
  return null;
}

export function resolveProviderOrigin(input: ProviderOriginInput): ProviderOrigin {
  const providerId = normalizeProviderId(input.providerId);

  const fixed = fixedProviderOriginById(providerId);
  if (fixed) return fixed;

  const fromEndpoint = originFromBaseUrl(input.baseUrl);
  if (fromEndpoint) return fromEndpoint;

  if (LOCAL_PROVIDER_IDS.has(providerId)) return "local";

  // Sem endpoint conhecido, um provedor desconhecido não é tratado como local.
  return "external";
}

export type ProviderHostAddressResolver = (hostname: string) => Promise<readonly string[]>;

export function isProviderOrigin(value: unknown): value is ProviderOrigin {
  return value === "local" || value === "institutional" || value === "external";
}

export function classifyProviderHostAddresses(addresses: readonly string[]): ProviderOrigin | null {
  const origins = new Set<ProviderOrigin>();
  for (const raw of addresses) {
    const address = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!address) continue;
    if (isLoopbackOrLocalHost(address)) {
      origins.add("local");
    } else if (isPrivateIpv4(address) || isPrivateIpv6(address)) {
      origins.add("institutional");
    } else {
      origins.add("external");
    }
  }
  if (origins.size === 0) return null;
  if (origins.has("external")) return "external";
  if (origins.has("institutional")) return "institutional";
  return "local";
}

const PROVIDER_HOST_ORIGIN_CACHE_MS = 5 * 60 * 1000;
const PROVIDER_HOST_ORIGIN_FAILURE_CACHE_MS = 30 * 1000;
const providerHostOriginCache = new Map<string, { origin: ProviderOrigin | null; expiresAt: number }>();
const providerHostOriginInflight = new Map<string, Promise<ProviderOrigin | null>>();

async function resolveProviderHostAddressesViaDesktopOrDefault(hostname: string): Promise<readonly string[]> {
  if (typeof window === "undefined" || !window.__OPENWORK_ELECTRON__?.invokeDesktop) return [];
  try {
    const result = await resolveProviderHostAddressesViaDesktop(hostname);
    return Array.isArray(result?.addresses)
      ? result.addresses.filter((address: unknown): address is string => typeof address === "string")
      : [];
  } catch {
    return [];
  }
}

async function resolveHostnameOriginWithCache(
  hostname: string,
  resolveAddresses: ProviderHostAddressResolver,
): Promise<ProviderOrigin | null> {
  const cached = providerHostOriginCache.get(hostname);
  if (cached && cached.expiresAt > Date.now()) return cached.origin;
  if (cached) providerHostOriginCache.delete(hostname);

  const pending = providerHostOriginInflight.get(hostname);
  if (pending) return pending;

  const promise = (async () => {
    let origin: ProviderOrigin | null = null;
    try {
      const addresses = await resolveAddresses(hostname);
      origin = classifyProviderHostAddresses(addresses);
    } catch {
      origin = null;
    }
    const ttl = origin ? PROVIDER_HOST_ORIGIN_CACHE_MS : PROVIDER_HOST_ORIGIN_FAILURE_CACHE_MS;
    providerHostOriginCache.set(hostname, { origin, expiresAt: Date.now() + ttl });
    return origin;
  })().finally(() => {
    providerHostOriginInflight.delete(hostname);
  });
  providerHostOriginInflight.set(hostname, promise);
  return promise;
}

/**
 * Resolve a origem de um provedor consultando o DNS para hostnames que não são
 * IPs nem domínios internos conhecidos. Usado ao carregar o catálogo de
 * provedores no desktop para não classificar, por engano, um hostname interno
 * com DNS resolvido para uma faixa privada como provedor de nuvem externa.
 */
export async function resolveProviderOriginWithDns(
  input: ProviderOriginInput,
  resolveAddresses: ProviderHostAddressResolver = resolveProviderHostAddressesViaDesktopOrDefault,
): Promise<ProviderOrigin> {
  const providerId = normalizeProviderId(input.providerId);

  const fixed = fixedProviderOriginById(providerId);
  if (fixed) return fixed;

  const hostname = parseHostname(input.baseUrl);
  if (hostname) {
    const known = originFromKnownHostname(hostname);
    if (known) return known;
    if (!isIpLiteral(hostname)) {
      const resolved = await resolveHostnameOriginWithCache(hostname, resolveAddresses);
      if (resolved) return resolved;
    }
    return "external";
  }

  if (LOCAL_PROVIDER_IDS.has(providerId)) return "local";
  return "external";
}

/** Nome de exibição do provedor, com fallback para o id. */
export function resolveProviderOriginName(input: ProviderOriginInput): string {
  const name = (input.providerName ?? "").trim();
  if (name) return name;
  const id = (input.providerId ?? "").trim();
  return id || "—";
}

/** Lê o endpoint configurado no bloco `options` de um provedor. */
export function resolveProviderBaseUrl(
  options: Record<string, unknown> | null | undefined,
): string | null {
  for (const key of ["baseURL", "baseUrl"]) {
    const value = options?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export type ProviderOriginProviderItem = {
  id: string;
  name?: string | null;
  options?: Record<string, unknown> | null;
  origin?: ProviderOrigin | null;
};

/** Classifica um provedor do catálogo (id + nome + endpoint + origem anotada). */
export function resolveProviderOriginFromProvider(provider: ProviderOriginProviderItem): ProviderOrigin {
  if (isProviderOrigin(provider.origin)) return provider.origin;
  return resolveProviderOrigin({
    providerId: provider.id,
    providerName: provider.name,
    baseUrl: resolveProviderBaseUrl(provider.options),
  });
}

/** Classifica um provedor do catálogo resolvendo o hostname por DNS quando necessário. */
export async function resolveProviderOriginFromProviderWithDns(
  provider: ProviderOriginProviderItem,
  resolveAddresses: ProviderHostAddressResolver = resolveProviderHostAddressesViaDesktopOrDefault,
): Promise<ProviderOrigin> {
  if (isProviderOrigin(provider.origin)) return provider.origin;
  return resolveProviderOriginWithDns({
    providerId: provider.id,
    providerName: provider.name,
    baseUrl: resolveProviderBaseUrl(provider.options),
  }, resolveAddresses);
}

/**
 * Classifica uma opção de modelo. Quando o catálogo já anotou a origem, ela é
 * autoritativa; senão cai no id do provedor (as opções de fallback vindas da
 * nuvem não carregam endpoint).
 */
export function resolveModelOptionOrigin(option: {
  providerID: string;
  description?: string | null;
  origin?: ProviderOrigin;
}): ProviderOrigin {
  if (option.origin) return option.origin;
  return resolveProviderOrigin({
    providerId: option.providerID,
    providerName: option.description,
  });
}
