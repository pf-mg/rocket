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

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false;
  const octets = parts.map(Number);
  if (!octets.every((octet) => octet >= 0 && octet <= 255)) return false;
  if (octets[0] === 10) return true;
  if (octets[0] === 192 && octets[1] === 168) return true;
  if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) return true;
  if (octets[0] === 169 && octets[1] === 254) return true;
  return false;
}

function isPrivateIpv6(hostname: string): boolean {
  return /^f[cd][0-9a-f]{2}:/i.test(hostname) || hostname.startsWith("fe80:");
}

function isInstitutionalHostname(hostname: string): boolean {
  if (INSTITUTIONAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;
  // Hostname de intranet sem domínio (ex.: http://pleiades:8000). DNS público
  // normalmente exige um ponto; um rótulo único é tratado como rede interna.
  return !hostname.includes(".") && !hostname.includes(":") && /^[a-z0-9-]+$/.test(hostname);
}

function originFromBaseUrl(baseUrl: string | null | undefined): ProviderOrigin | null {
  const hostname = parseHostname(baseUrl);
  if (!hostname) return null;
  if (isLoopbackOrLocalHost(hostname)) return "local";
  if (isPrivateIpv4(hostname) || isPrivateIpv6(hostname)) return "institutional";
  if (isInstitutionalHostname(hostname)) return "institutional";
  return "external";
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
export function resolveProviderOrigin(input: ProviderOriginInput): ProviderOrigin {
  const providerId = normalizeProviderId(input.providerId);

  if (INSTITUTIONAL_PROVIDER_IDS.has(providerId)) return "institutional";
  if (providerId.startsWith("lpr_") || providerId === "openwork") return "external";
  if (EXTERNAL_PROVIDER_IDS.has(providerId)) return "external";

  const fromEndpoint = originFromBaseUrl(input.baseUrl);
  if (fromEndpoint) return fromEndpoint;

  if (LOCAL_PROVIDER_IDS.has(providerId)) return "local";

  // Sem endpoint conhecido, um provedor desconhecido não é tratado como local.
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

/** Classifica um provedor do catálogo (id + nome + endpoint). */
export function resolveProviderOriginFromProvider(provider: {
  id: string;
  name?: string | null;
  options?: Record<string, unknown> | null;
}): ProviderOrigin {
  return resolveProviderOrigin({
    providerId: provider.id,
    providerName: provider.name,
    baseUrl: resolveProviderBaseUrl(provider.options),
  });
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
