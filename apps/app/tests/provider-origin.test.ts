import { describe, expect, test } from "bun:test";

import { resolveProviderOrigin } from "../src/app/lib/provider-origin";

describe("provider origin", () => {
  test("local providers and loopback endpoints stay local", () => {
    expect(resolveProviderOrigin({ providerId: "ollama" })).toBe("local");
    expect(resolveProviderOrigin({ providerId: "lmstudio" })).toBe("local");
    expect(resolveProviderOrigin({
      providerId: "custom",
      baseUrl: "http://localhost:11434/v1",
    })).toBe("local");
    expect(resolveProviderOrigin({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:8080/v1",
    })).toBe("local");
  });

  test("Pleiades and private networks are institutional", () => {
    expect(resolveProviderOrigin({ providerId: "pleiades" })).toBe("institutional");
    expect(resolveProviderOrigin({
      providerId: "custom",
      baseUrl: "http://10.20.30.40:8000/v1", // neutrality:allow private-ip
    })).toBe("institutional");
    expect(resolveProviderOrigin({
      providerId: "custom",
      baseUrl: "https://pleiades.internal/v1",
    })).toBe("institutional");
    expect(resolveProviderOrigin({
      providerId: "custom",
      baseUrl: "http://pleiades:8000/v1",
    })).toBe("institutional");
    expect(resolveProviderOrigin({
      providerId: "custom",
      baseUrl: "http://[fd00::1]:8000/v1",
    })).toBe("institutional");
  });

  test("unknown and public endpoints are external by default", () => {
    expect(resolveProviderOrigin({ providerId: "openrouter" })).toBe("external");
    expect(resolveProviderOrigin({ providerId: "openwork" })).toBe("external");
    expect(resolveProviderOrigin({ providerId: "lpr_acme" })).toBe("external");
    expect(resolveProviderOrigin({ providerId: "custom" })).toBe("external");
    expect(resolveProviderOrigin({
      providerId: "custom",
      baseUrl: "https://api.example.com/v1",
    })).toBe("external");
  });

  test("known cloud providers stay external even behind a local gateway", () => {
    expect(resolveProviderOrigin({
      providerId: "openai",
      baseUrl: "http://localhost:1234/v1",
    })).toBe("external");
    expect(resolveProviderOrigin({
      providerId: "lpr_acme",
      baseUrl: "http://localhost:8080/v1",
    })).toBe("external");
  });

  test("the endpoint decides for custom providers", () => {
    // A custom local proxy is local...
    expect(resolveProviderOrigin({
      providerId: "my-lab",
      baseUrl: "http://localhost:1234/v1",
    })).toBe("local");

    // ...but an unknown id pointed at a public endpoint is external.
    expect(resolveProviderOrigin({
      providerId: "my-lab",
      baseUrl: "https://models.example.org/v1",
    })).toBe("external");
  });
});
