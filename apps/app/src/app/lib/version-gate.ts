// Version comparator + update gating helpers.
//
// Ported from dev's Solid system-state.ts (#1476 + #1512). Pure functions
// so they're reusable from any React feature site once the updater flow
// gets wired.

import {
  createDenClient,
  readDenSettings,
  type DenAppVersionMetadata,
  type DenDesktopConfig,
} from "./den";
import type { ReleaseChannel } from "../types";

declare global {
  interface Window {
    __openworkReadDesktopVersionMetadataEval?: () => DenAppVersionMetadata | Promise<DenAppVersionMetadata>;
  }
}

type ParsedVersion = {
  release: number[];
  prerelease: string[];
};

function parseComparableVersion(value: string): ParsedVersion | null {
  const normalized = value.trim().replace(/^v/i, "");
  if (!normalized) return null;

  const [versionCore] = normalized.split("+", 1);
  if (!versionCore) return null;

  const [releasePart, prereleasePart = ""] = versionCore.split("-", 2);
  const release = releasePart.split(".").map((segment) => Number(segment));
  if (!release.length || release.some((segment) => !Number.isInteger(segment) || segment < 0)) {
    return null;
  }

  const prerelease = prereleasePart
    .split(".")
    .flatMap((segment) => {
      const trimmed = segment.trim();
      return trimmed ? [trimmed] : [];
    });

  return { release, prerelease };
}

function comparePrereleaseIdentifiers(left: string[], right: string[]): number {
  // semver-ish: absence of prerelease ranks higher than presence.
  if (!left.length && !right.length) return 0;
  if (!left.length) return 1;
  if (!right.length) return -1;

  const count = Math.max(left.length, right.length);
  for (let index = 0; index < count; index += 1) {
    const leftPart = left[index];
    const rightPart = right[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;

    const leftNumeric = /^\d+$/.test(leftPart) ? Number(leftPart) : null;
    const rightNumeric = /^\d+$/.test(rightPart) ? Number(rightPart) : null;

    if (leftNumeric !== null && rightNumeric !== null) {
      if (leftNumeric !== rightNumeric) return leftNumeric < rightNumeric ? -1 : 1;
      continue;
    }

    if (leftNumeric !== null) return -1;
    if (rightNumeric !== null) return 1;

    const comparison = leftPart.localeCompare(rightPart);
    if (comparison !== 0) return comparison < 0 ? -1 : 1;
  }

  return 0;
}

function releasePart(value: string): number[] | null {
  return parseComparableVersion(value)?.release ?? null;
}

function normalizeStableDesktopVersion(value: string): string | null {
  const normalized = value.trim().replace(/^v/i, "");
  return /^\d+\.\d+\.\d+$/.test(normalized) ? normalized : null;
}

/**
 * Compare two version strings. Returns -1 / 0 / 1 as usual, or null if
 * either side fails to parse. Accepts an optional leading `v` and handles
 * prerelease tags (e.g. `0.11.212-alpha.3`).
 */
export function compareVersions(left: string, right: string): number | null {
  const parsedLeft = parseComparableVersion(left);
  const parsedRight = parseComparableVersion(right);
  if (!parsedLeft || !parsedRight) return null;

  const count = Math.max(parsedLeft.release.length, parsedRight.release.length);
  for (let index = 0; index < count; index += 1) {
    const leftPart = parsedLeft.release[index] ?? 0;
    const rightPart = parsedRight.release[index] ?? 0;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }

  return comparePrereleaseIdentifiers(parsedLeft.prerelease, parsedRight.prerelease);
}

/**
 * Apply the org-level `allowedDesktopVersions` filter (dev #1512). When
 * the array is unset, everything is allowed; when it's set, the candidate
 * update version must match one of the allowed versions exactly (by
 * semver comparison, so leading `v` prefixes and trailing build metadata
 * are treated equivalently).
 */
export function isUpdateAllowedByDesktopConfig(
  updateVersion: string,
  desktopConfig: DenDesktopConfig | null | undefined,
): boolean {
  if (!Array.isArray(desktopConfig?.allowedDesktopVersions)) {
    return true;
  }

  return desktopConfig.allowedDesktopVersions.some(
    (allowedVersion) => compareVersions(updateVersion, allowedVersion) === 0,
  );
}

export function isAlphaChannelAllowedByDesktopConfig(
  desktopConfig: DenDesktopConfig | null | undefined,
): boolean {
  return desktopConfig?.allowAlphaUpdates !== false;
}

export function resolveDesktopUpdateChannel(
  channel: ReleaseChannel,
  desktopConfig: DenDesktopConfig | null | undefined,
): ReleaseChannel {
  return channel === "alpha" && !isAlphaChannelAllowedByDesktopConfig(desktopConfig)
    ? "stable"
    : channel;
}

export function selectApprovedStableUpdateCandidates(input: {
  currentVersion: string;
  latestVersion: string;
  desktopConfig: DenDesktopConfig | null | undefined;
}): string[] {
  const allowed = input.desktopConfig?.allowedDesktopVersions;
  if (!Array.isArray(allowed)) return [];
  if (parseComparableVersion(input.currentVersion) === null) return [];
  if (parseComparableVersion(input.latestVersion) === null) return [];

  const candidates = new Set<string>();
  for (const version of allowed) {
    const normalized = normalizeStableDesktopVersion(version);
    if (!normalized) continue;
    if (compareVersions(normalized, input.currentVersion) !== 1) continue;
    const comparisonToLatest = compareVersions(normalized, input.latestVersion);
    if (comparisonToLatest === null || comparisonToLatest > 0) continue;
    candidates.add(normalized);
  }
  return [...candidates].sort((left, right) => (compareVersions(right, left) ?? 0));
}

export async function readFreshDenAppVersionMetadata(): Promise<DenAppVersionMetadata> {
  if (import.meta.env.DEV && typeof window !== "undefined" && window.__openworkReadDesktopVersionMetadataEval) {
    return window.__openworkReadDesktopVersionMetadataEval();
  }
  const settings = readDenSettings();
  const token = settings.authToken?.trim() ?? "";
  return createDenClient({
    baseUrl: settings.baseUrl,
    ...(token ? { token } : {}),
  }).getAppVersionMetadata();
}

/**
 * Alpha channel updates are gated by the organization's channel switch and,
 * when configured, its allowedDesktopVersions list. Rocket release manifests
 * on GitHub are the source of truth for which versions are published; the
 * legacy Den app-version inventory is not used for the update gate.
 */
export async function isAlphaUpdateAllowed(
  updateVersion: string,
  desktopConfig: DenDesktopConfig | null | undefined,
): Promise<boolean> {
  if (!isAlphaChannelAllowedByDesktopConfig(desktopConfig)) return false;
  return isUpdateAllowedByDesktopConfig(updateVersion, desktopConfig);
}

/**
 * Update gate for the active organization: when allowedDesktopVersions is set,
 * the candidate must be on that list. Published release manifests are trusted
 * directly, without requiring the inherited Den app-version metadata to
 * advertise Rocket versions.
 */
export async function isUpdateAllowed(
  updateVersion: string,
  desktopConfig: DenDesktopConfig | null | undefined,
): Promise<boolean> {
  return isUpdateAllowedByDesktopConfig(updateVersion, desktopConfig);
}
