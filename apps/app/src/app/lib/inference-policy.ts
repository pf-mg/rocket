/**
 * Política local de inferência do Rocket.
 *
 * Não é uma política do Den/OpenWork Cloud. O Pleiades é a nuvem
 * institucional; quando ele publicar uma política, ela será a fonte padrão.
 * Sem política do Pleiades, o Rocket permite nuvem externa e sinaliza a
 * origem; o usuário pode sobrescrever isso nas configurações do Pleiades.
 */
export type ExternalProviderPolicy = "follow" | "allow" | "block";

export const DEFAULT_EXTERNAL_PROVIDER_POLICY: ExternalProviderPolicy = "follow";

export function normalizeExternalProviderPolicy(value: unknown): ExternalProviderPolicy {
  return value === "allow" || value === "block" ? value : "follow";
}

export function resolveExternalProvidersAllowed(input: {
  localPolicy: ExternalProviderPolicy;
  /** Future policy returned by the Pleiades service, when available. */
  pleiadesPolicy?: boolean | null;
}): boolean {
  if (input.localPolicy === "allow") return true;
  if (input.localPolicy === "block") return false;
  return input.pleiadesPolicy ?? true;
}
