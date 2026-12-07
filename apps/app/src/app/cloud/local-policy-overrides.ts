/**
 * Overrides locais de política, por dispositivo.
 *
 * Eles existem para desbloquear uma capacidade que a organização restringe
 * quando o usuário precisa testar ou operar localmente. Não são sincronizados
 * com o Den e não substituem a política da organização em outros dispositivos.
 */
export type LocalPolicyOverrides = {
  /** true = permite provedores de nuvem externa neste dispositivo. */
  allowExternalProviders: boolean;
};

export const LOCAL_POLICY_OVERRIDES_KEY = "openwork.localPolicyOverrides.v1";

export const DEFAULT_LOCAL_POLICY_OVERRIDES: LocalPolicyOverrides = {
  allowExternalProviders: false,
};

export function normalizeLocalPolicyOverrides(value: unknown): LocalPolicyOverrides {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_LOCAL_POLICY_OVERRIDES };
  }
  const allowExternalProviders = Reflect.get(value, "allowExternalProviders");
  return {
    allowExternalProviders: allowExternalProviders === true,
  };
}

export function readLocalPolicyOverrides(): LocalPolicyOverrides {
  if (typeof window === "undefined") return { ...DEFAULT_LOCAL_POLICY_OVERRIDES };
  try {
    const raw = window.localStorage.getItem(LOCAL_POLICY_OVERRIDES_KEY);
    if (!raw) return { ...DEFAULT_LOCAL_POLICY_OVERRIDES };
    return normalizeLocalPolicyOverrides(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_LOCAL_POLICY_OVERRIDES };
  }
}

export function writeLocalPolicyOverrides(value: LocalPolicyOverrides): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_POLICY_OVERRIDES_KEY, JSON.stringify(value));
  } catch {
    // Storage failures are non-fatal; the in-memory state still applies.
  }
}
