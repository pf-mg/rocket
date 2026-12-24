import { describe, expect, test } from "bun:test";
import type { ProviderListResponse } from "@opencode-ai/sdk/v2/client";

import type { Client } from "../src/app/types";
import {
  classifyProviderHostAddresses,
  resolveProviderOrigin,
  resolveProviderOriginFromProvider,
  resolveProviderOriginFromProviderWithDns,
  resolveProviderOriginWithDns,
} from "../src/app/lib/provider-origin";
import { fetchProviderList } from "../src/react-app/infra/provider-list-query";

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

describe("provider origin DNS resolution", () => {
  test("classifies resolved addresses with external answers taking precedence", () => {
    expect(classifyProviderHostAddresses(["10.20.30.40"])).toBe("institutional"); // neutrality:allow private-ip
    expect(classifyProviderHostAddresses(["192.168.1.10"])).toBe("institutional"); // neutrality:allow private-ip
    expect(classifyProviderHostAddresses(["127.0.0.1"])).toBe("local"); // neutrality:allow private-ip
    expect(classifyProviderHostAddresses(["::ffff:10.20.30.40"])).toBe("institutional"); // neutrality:allow private-ip
    expect(classifyProviderHostAddresses(["10.20.30.40", "8.8.8.8"])).toBe("external"); // neutrality:allow private-ip
    expect(classifyProviderHostAddresses([])).toBeNull();
  });

  test("resolves internal DNS hostnames like an IP endpoint", async () => {
    const resolveInternal = async (hostname: string) =>
      hostname === "llm.work.example" ? ["10.20.30.40"] : []; // neutrality:allow private-ip

    expect(await resolveProviderOriginWithDns({
      providerId: "custom",
      baseUrl: "http://llm.work.example/v1",
    }, resolveInternal)).toBe("institutional");

    expect(await resolveProviderOriginFromProviderWithDns({
      id: "custom",
      options: { baseURL: "http://llm.work.example:8000/v1" },
    }, resolveInternal)).toBe("institutional");
  });

  test("falls back to external when public DNS or lookup failure cannot prove internal", async () => {
    expect(await resolveProviderOriginWithDns({
      providerId: "custom",
      baseUrl: "http://public-llm.mg.example/v1",
    }, async () => ["8.8.8.8"])).toBe("external");

    expect(await resolveProviderOriginWithDns({
      providerId: "custom",
      baseUrl: "http://unresolved-llm.mg.example/v1",
    }, async () => {
      throw new Error("NXDOMAIN");
    })).toBe("external");
  });

  test("keeps known cloud provider ids external without consulting DNS", async () => {
    let lookups = 0;
    const resolveAddresses = async () => {
      lookups += 1;
      return ["10.20.30.40"]; // neutrality:allow private-ip
    };

    expect(await resolveProviderOriginWithDns({
      providerId: "openai",
      baseUrl: "http://llm.work.example/v1",
    }, resolveAddresses)).toBe("external");
    expect(lookups).toBe(0);
  });

  test("honors an annotated provider origin", () => {
    expect(resolveProviderOriginFromProvider({
      id: "custom",
      options: { baseURL: "http://llm.work.example/v1" },
      origin: "institutional",
    })).toBe("institutional");
  });

  test("annotates provider catalog origin after DNS lookup in the desktop bridge", async () => {
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        __OPENWORK_ELECTRON__: {
          invokeDesktop: async (command: string, hostname: string) => {
            expect(command).toBe("resolveProviderHostAddresses");
            return {
              addresses: hostname === "llm.work.example" ? ["10.20.30.40"] : [], // neutrality:allow private-ip
              error: null,
            };
          },
        },
      },
    });
    try {
      const response = {
        all: [{
          id: "corp-llm",
          name: "Corp LLM",
          source: "custom",
          env: [],
          options: { baseURL: "http://llm.work.example:8000/v1" },
          models: {},
        }],
        connected: ["corp-llm"],
        default: {},
      } as ProviderListResponse;
      const client = {
        provider: { list: async () => ({ data: response }) },
      } as unknown as Client;

      const list = await fetchProviderList({
        client,
        baseUrl: "http://localhost:1",
        directory: "/tmp/provider-origin-dns-test",
      });

      expect(resolveProviderOriginFromProvider(list.all[0]!)).toBe("institutional");
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
    }
  });
});
