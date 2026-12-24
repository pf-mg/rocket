import { describe, expect, test } from "bun:test";
import {
  isAlphaChannelAllowedByDesktopConfig,
  isAlphaUpdateAllowed,
  isUpdateAllowed,
  isUpdateAllowedByDesktopConfig,
  resolveDesktopUpdateChannel,
  selectApprovedStableUpdateCandidates,
} from "../src/app/lib/version-gate";

describe("alpha desktop update policy", () => {
  test("keeps alpha available when the policy is missing or enabled", () => {
    expect(isAlphaChannelAllowedByDesktopConfig({})).toBe(true);
    expect(isAlphaChannelAllowedByDesktopConfig({ allowAlphaUpdates: true })).toBe(true);
    expect(resolveDesktopUpdateChannel("alpha", {})).toBe("alpha");
  });

  test("forces policy-disabled alpha selections back to stable", () => {
    const desktopConfig = { allowAlphaUpdates: false };

    expect(isAlphaChannelAllowedByDesktopConfig(desktopConfig)).toBe(false);
    expect(resolveDesktopUpdateChannel("alpha", desktopConfig)).toBe("stable");
    expect(resolveDesktopUpdateChannel("stable", desktopConfig)).toBe("stable");
  });

  test("blocks policy-disabled alpha builds", async () => {
    await expect(
      isAlphaUpdateAllowed("999.0.0-alpha.1", { allowAlphaUpdates: false }),
    ).resolves.toBe(false);
  });

  test("does not depend on legacy Den version metadata for alpha updates", async () => {
    await expect(
      isAlphaUpdateAllowed("1.0.1-alpha.1", { allowAlphaUpdates: true }),
    ).resolves.toBe(true);
  });

  test("keeps an explicit organization version allowlist in force for alpha", async () => {
    await expect(
      isAlphaUpdateAllowed("1.0.1-alpha.2", {
        allowAlphaUpdates: true,
        allowedDesktopVersions: ["1.0.0"],
      }),
    ).resolves.toBe(false);
    await expect(
      isAlphaUpdateAllowed("1.0.1-alpha.2", {
        allowAlphaUpdates: true,
        allowedDesktopVersions: ["1.0.1-alpha.2"],
      }),
    ).resolves.toBe(true);
  });
});

describe("stable update gate", () => {
  test("allows published versions by default without legacy Den metadata", async () => {
    expect(isUpdateAllowedByDesktopConfig("1.0.1", {})).toBe(true);
    await expect(isUpdateAllowed("1.0.1", {})).resolves.toBe(true);
  });

  test("applies the organization allowedDesktopVersions filter", async () => {
    const desktopConfig = { allowedDesktopVersions: ["1.0.0", "1.0.1"] };

    expect(isUpdateAllowedByDesktopConfig("1.0.1", desktopConfig)).toBe(true);
    expect(isUpdateAllowedByDesktopConfig("1.0.2", desktopConfig)).toBe(false);
    await expect(isUpdateAllowed("1.0.2", desktopConfig)).resolves.toBe(false);
  });
});

describe("selectApprovedStableUpdateCandidates", () => {
  test("returns no fallback candidates when no organization allowlist is configured", () => {
    expect(selectApprovedStableUpdateCandidates({
      currentVersion: "1.0.0",
      latestVersion: "1.0.3",
      desktopConfig: {},
    })).toEqual([]);
  });

  test("selects allowed stable versions newer than installed and not above latest, newest first", () => {
    expect(selectApprovedStableUpdateCandidates({
      currentVersion: "1.0.0",
      latestVersion: "1.0.3",
      desktopConfig: {
        allowedDesktopVersions: ["0.9.9", "1.0.1", "1.0.2", "1.0.4", "v1.0.1"],
      },
    })).toEqual(["1.0.2", "1.0.1"]);
  });

  test("drops invalid and prerelease entries from the stable fallback", () => {
    expect(selectApprovedStableUpdateCandidates({
      currentVersion: "1.0.0",
      latestVersion: "1.0.2",
      desktopConfig: {
        allowedDesktopVersions: ["not-a-version", "1.0.1-beta.1", "1.0.1"],
      },
    })).toEqual(["1.0.1"]);
  });

  test("updates an installed prerelease to an approved stable release", () => {
    expect(selectApprovedStableUpdateCandidates({
      currentVersion: "1.0.0-beta.4",
      latestVersion: "1.0.1",
      desktopConfig: { allowedDesktopVersions: ["1.0.0", "1.0.1"] },
    })).toEqual(["1.0.1", "1.0.0"]);
  });
});
