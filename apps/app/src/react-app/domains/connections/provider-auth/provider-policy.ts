import {
  DESKTOP_RESTRICTION_OPENCODE_PROVIDER_ID,
  isDesktopProviderBlocked,
  type DesktopAppRestrictionChecker,
} from "@/app/cloud/desktop-app-restrictions";
import { resolveModelOptionOrigin } from "@/app/lib/provider-origin";
import type { ModelOption, ModelRef } from "@/app/types";
import { isCloudManagedProviderKey } from "./cloud-provider-config";

export type ProviderDesktopPolicyInput = {
  providerId: string;
  restrictToCloud: boolean;
  checkRestriction: DesktopAppRestrictionChecker;
};

export type ProviderAddRestrictionInput = {
  providerId?: string | null;
  checkRestriction: DesktopAppRestrictionChecker;
};

export type FilterEntitledModelOptionsInput = {
  restrictToCloud: boolean;
  checkRestriction: DesktopAppRestrictionChecker;
  /** When false, external cloud options are not eligible for replacement. */
  allowExternalProviders?: boolean;
};

export type ModelEntitlementOption = Pick<ModelOption, "providerID" | "modelID" | "origin"> & {
  disabled?: boolean;
};

export function isProviderAllowedByDesktopPolicy(input: ProviderDesktopPolicyInput) {
  const providerId = input.providerId.trim();
  if (!providerId) return false;

  if (
    isDesktopProviderBlocked({
      providerId,
      checkRestriction: input.checkRestriction,
    })
  ) {
    return false;
  }

  if (!input.restrictToCloud) return true;
  if (isCloudManagedProviderKey(providerId)) return true;
  return providerId.toLowerCase() === DESKTOP_RESTRICTION_OPENCODE_PROVIDER_ID;
}

export function isProviderAddRestrictedByDesktopPolicy(input: ProviderAddRestrictionInput) {
  const restrictToCloud = input.checkRestriction({ restriction: "allowCustomProviders" });
  if (!restrictToCloud) return false;

  const providerId = input.providerId?.trim() ?? "";
  if (!providerId) return true;

  return !isProviderAllowedByDesktopPolicy({
    providerId,
    restrictToCloud,
    checkRestriction: input.checkRestriction,
  });
}

/**
 * Organization policy gate for external cloud models. When external providers
 * are disallowed, only local and institutional endpoints remain selectable.
 */
export function filterExternalModelOptions<
  T extends Pick<ModelOption, "providerID" | "description" | "origin">,
>(options: readonly T[], allowExternalProviders: boolean): T[] {
  if (allowExternalProviders) return [...options];
  return options.filter((option) => resolveModelOptionOrigin(option) !== "external");
}

export function filterEntitledModelOptions<T extends Pick<ModelOption, "providerID"> & { disabled?: boolean }>(
  options: readonly T[],
  input: FilterEntitledModelOptionsInput,
): T[] {
  return options.filter((option) => {
    if (option.disabled) return false;
    return isProviderAllowedByDesktopPolicy({
      providerId: option.providerID,
      restrictToCloud: input.restrictToCloud,
      checkRestriction: input.checkRestriction,
    });
  });
}

export function resolveEntitledOrgDefaultModel(
  options: readonly ModelEntitlementOption[],
  input: FilterEntitledModelOptionsInput & { currentDefault: ModelRef | null },
): ModelRef | null {
  const allowExternalProviders = input.allowExternalProviders ?? true;
  const entitled = filterExternalModelOptions(
    filterEntitledModelOptions(options, input),
    allowExternalProviders,
  );
  const currentOption = input.currentDefault
    ? options.find((option) =>
        option.providerID === input.currentDefault?.providerID
        && option.modelID === input.currentDefault.modelID)
    : null;
  const currentOrigin = currentOption
    ? resolveModelOptionOrigin(currentOption)
    : input.currentDefault
      ? resolveModelOptionOrigin({ providerID: input.currentDefault.providerID })
      : null;
  const currentExternalBlocked = currentOrigin === "external" && !allowExternalProviders;

  if (
    input.currentDefault &&
    !currentExternalBlocked &&
    // A catalog is an availability snapshot, not permission to replace a
    // remembered organization selection. Let unavailable-model recovery ask
    // the user when that model is truly gone.
    (isCloudManagedProviderKey(input.currentDefault.providerID) || entitled.some(
      (option) =>
        option.providerID === input.currentDefault?.providerID &&
        option.modelID === input.currentDefault.modelID,
    ))
  ) {
    return null;
  }

  // When external providers are blocked, repair the default with the first
  // eligible local/institutional option; otherwise keep the historical
  // preference for an organization-managed cloud model.
  const replacement = allowExternalProviders
    ? entitled.find((option) => isCloudManagedProviderKey(option.providerID))
    : entitled[0];
  return replacement
    ? { providerID: replacement.providerID, modelID: replacement.modelID }
    : null;
}
