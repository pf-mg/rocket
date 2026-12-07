import { describe, expect, test } from "bun:test";

import {
  DEFAULT_EXTERNAL_PROVIDER_POLICY,
  normalizeExternalProviderPolicy,
  resolveExternalProvidersAllowed,
} from "../src/app/lib/inference-policy";

describe("inference policy", () => {
  test("normalizes unknown values to follow", () => {
    expect(normalizeExternalProviderPolicy(undefined)).toBe(DEFAULT_EXTERNAL_PROVIDER_POLICY);
    expect(normalizeExternalProviderPolicy("yes")).toBe("follow");
    expect(normalizeExternalProviderPolicy("allow")).toBe("allow");
    expect(normalizeExternalProviderPolicy("block")).toBe("block");
  });

  test("follows Pleiades when available and allows by default without it", () => {
    expect(resolveExternalProvidersAllowed({
      localPolicy: "follow",
      pleiadesPolicy: false,
    })).toBe(false);
    expect(resolveExternalProvidersAllowed({
      localPolicy: "follow",
      pleiadesPolicy: true,
    })).toBe(true);
    expect(resolveExternalProvidersAllowed({
      localPolicy: "follow",
      pleiadesPolicy: null,
    })).toBe(true);
  });

  test("local allow and block override the Pleiades policy", () => {
    expect(resolveExternalProvidersAllowed({
      localPolicy: "allow",
      pleiadesPolicy: false,
    })).toBe(true);
    expect(resolveExternalProvidersAllowed({
      localPolicy: "block",
      pleiadesPolicy: true,
    })).toBe(false);
  });
});
