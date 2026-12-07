import { create } from "zustand";

import {
  DEFAULT_EXTERNAL_PROVIDER_POLICY,
  normalizeExternalProviderPolicy,
  resolveExternalProvidersAllowed,
  type ExternalProviderPolicy,
} from "@/app/lib/inference-policy";

const STORAGE_KEY = "openwork.inferencePolicy.v1";

type StoredInferencePolicy = {
  externalProviders?: unknown;
};

function readStoredPolicy(): ExternalProviderPolicy {
  if (typeof window === "undefined") return DEFAULT_EXTERNAL_PROVIDER_POLICY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_EXTERNAL_PROVIDER_POLICY;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_EXTERNAL_PROVIDER_POLICY;
    }
    return normalizeExternalProviderPolicy(
      Reflect.get(parsed as StoredInferencePolicy, "externalProviders"),
    );
  } catch {
    return DEFAULT_EXTERNAL_PROVIDER_POLICY;
  }
}

function writeStoredPolicy(externalProviders: ExternalProviderPolicy): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ externalProviders }),
    );
  } catch {
    // Storage failures are non-fatal; the in-memory policy still applies.
  }
}

type InferencePolicyStore = {
  externalProviderPolicy: ExternalProviderPolicy;
  setExternalProviderPolicy: (value: ExternalProviderPolicy) => void;
};

export const useInferencePolicyStore = create<InferencePolicyStore>((set) => ({
  externalProviderPolicy: readStoredPolicy(),
  setExternalProviderPolicy: (value) => {
    const next = normalizeExternalProviderPolicy(value);
    writeStoredPolicy(next);
    set({ externalProviderPolicy: next });
  },
}));

/** Non-hook access for stores and helpers created outside React. */
export function getExternalProvidersAllowed(): boolean {
  return resolveExternalProvidersAllowed({
    localPolicy: useInferencePolicyStore.getState().externalProviderPolicy,
  });
}

/** React subscription for components that render the effective policy. */
export function useExternalProvidersAllowed(): boolean {
  const localPolicy = useInferencePolicyStore((state) => state.externalProviderPolicy);
  return resolveExternalProvidersAllowed({ localPolicy });
}
