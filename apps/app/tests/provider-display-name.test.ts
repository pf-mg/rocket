import { describe, expect, test } from "bun:test";
import type { ProviderListResponse } from "@opencode-ai/sdk/v2/client";

import type { Client } from "../src/app/types";
import {
  OPENCODE_FREE_PROVIDER_NAME,
  resolveProviderDisplayName,
  resolveProviderName,
} from "../src/app/utils";
import { fetchProviderList } from "../src/react-app/infra/provider-list-query";

describe("provider display names", () => {
  test("renames the built-in opencode provider to Opencode Free", () => {
    expect(OPENCODE_FREE_PROVIDER_NAME).toBe("Opencode Free");
    expect(resolveProviderDisplayName("opencode")).toBe("Opencode Free");
    expect(resolveProviderName("opencode", "Opencode")).toBe("Opencode Free");
    expect(resolveProviderName(" OPENCODE ", "OpenCode Zen")).toBe("Opencode Free");
  });

  test("keeps names and friendly labels for other providers", () => {
    expect(resolveProviderName("openai", "OpenAI Custom")).toBe("OpenAI Custom");
    expect(resolveProviderName("anthropic", "")).toBe("Anthropic");
    expect(resolveProviderName("opencode-go", "OpenCode Go")).toBe("OpenCode Go");
  });

  test("normalizes provider catalog names returned by the engine", async () => {
    const response = {
      all: [
        { id: "opencode", name: "Opencode", source: "api", env: [], options: {}, models: {} },
        { id: "openai", name: "OpenAI", source: "env", env: [], options: {}, models: {} },
      ],
      connected: ["opencode", "openai"],
      default: {},
    } as ProviderListResponse;
    const client = {
      provider: { list: async () => ({ data: response }) },
    } as unknown as Client;

    const normalized = await fetchProviderList({
      client,
      baseUrl: "http://localhost:2",
      directory: "/tmp/provider-display-name-test",
    });

    expect(normalized.all[0]?.name).toBe("Opencode Free");
    expect(normalized.all[1]?.name).toBe("OpenAI");
  });
});
