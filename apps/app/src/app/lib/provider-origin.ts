import {
  classifyProviderHostAddresses,
  isProviderOrigin,
  resolveProviderBaseUrl,
  resolveProviderOrigin,
  resolveProviderOriginWithDns as resolveOriginWithHostnameResolver,
  type ProviderOrigin,
  type ProviderOriginInput,
} from "@openwork/provider-origin";

import { resolveProviderHostAddresses as resolveProviderHostAddressesViaDesktop } from "./desktop";

/**
 * Proveniência do modelo em uso. A classificação fica em
 * `@openwork/provider-origin` porque o servidor aplica as mesmas regras às
 * tarefas agendadas; aqui ficam o cache de DNS e os tipos do catálogo.
 */
export {
  classifyProviderHostAddresses,
  isProviderOrigin,
  resolveProviderBaseUrl,
  resolveProviderOrigin,
  type ProviderOrigin,
  type ProviderOriginInput,
};

export type ProviderHostAddressResolver = (hostname: string) => Promise<readonly string[]>;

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

/** Classificação com consulta de DNS, usada ao carregar o catálogo no desktop. */
export async function resolveProviderOriginWithDns(
  input: ProviderOriginInput,
  resolveAddresses: ProviderHostAddressResolver = resolveProviderHostAddressesViaDesktopOrDefault,
): Promise<ProviderOrigin> {
  return resolveOriginWithHostnameResolver(
    input,
    (hostname) => resolveHostnameOriginWithCache(hostname, resolveAddresses),
  );
}

/** Nome de exibição do provedor, com fallback para o id. */
export function resolveProviderOriginName(input: ProviderOriginInput): string {
  const name = (input.providerName ?? "").trim();
  if (name) return name;
  const id = (input.providerId ?? "").trim();
  return id || "—";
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
