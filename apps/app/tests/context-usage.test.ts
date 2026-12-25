import { afterEach, describe, expect, test } from "bun:test";

import {
  describeContextStatus,
  readCatalogContextLimit,
  readContextUsage,
  usageExceedsContext,
} from "../src/react-app/domains/session/context/context-usage";
import {
  canCreateOllamaVariant,
  createOllamaVariant,
  engineLimitForContext,
  fetchOllamaContext,
  measureOllamaContext,
  ollamaVariantName,
  parseLoadedOllamaContext,
  parseOllamaModelContext,
} from "../src/react-app/domains/session/context/ollama-context";
import { listSessionCommands, runSessionCommand } from "../src/app/lib/opencode-session";
import { buildLocalProviderBatchConfig } from "../src/react-app/domains/settings/openai-image-extension";

type Messages = Parameters<typeof readContextUsage>[0];

function user(id: string) {
  return { info: { id, role: "user" } };
}

function assistant(id: string, input: number, extra: Record<string, unknown> = {}) {
  return {
    info: { id, role: "assistant", tokens: { input, output: 10, reasoning: 0, cache: { read: 5, write: 0 } }, ...extra },
  };
}

const usage = (messages: unknown[], revert?: string) => readContextUsage(messages as Messages, revert);

describe("context usage", () => {
  test("uses the latest response and counts cached tokens", () => {
    expect(usage([user("1"), assistant("2", 100), user("3"), assistant("4", 200)]))
      .toEqual({ usedTokens: 215, compacted: false });
  });

  test("uses the largest request of the latest turn only", () => {
    expect(usage([user("1"), assistant("2", 9_000), user("3"), assistant("4", 800), assistant("5", 200)]).usedTokens)
      .toBe(815);
  });

  test("prefers the total reported by the provider and skips empty responses", () => {
    const total = { tokens: { total: 900, input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } } };
    const empty = { tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } };
    expect(usage([assistant("1", 0, total), assistant("2", 0, empty)]).usedTokens).toBe(900);
  });

  test("a finished summary hides the old number until the next response", () => {
    const messages = [assistant("1", 500), user("2"), assistant("3", 400, { summary: true })];
    expect(usage(messages)).toEqual({ usedTokens: null, compacted: true });
    expect(usage([...messages, user("4"), assistant("5", 50)])).toEqual({ usedTokens: 65, compacted: false });
  });

  test("a failed summary does not count as compacted", () => {
    expect(usage([assistant("1", 500), assistant("2", 400, { summary: true, error: { name: "X" } })]))
      .toEqual({ usedTokens: 515, compacted: false });
  });

  test("ignores reverted messages", () => {
    expect(usage([user("1"), assistant("2", 100), user("3"), assistant("4", 900)], "3").usedTokens).toBe(115);
  });

  test("reads the catalog limit, treating zero as unknown", () => {
    expect(readCatalogContextLimit({ limit: { context: 200_000, input: 150_000 } })).toBe(150_000);
    expect(readCatalogContextLimit({ limit: { context: 8_192 } })).toBe(8_192);
    expect(readCatalogContextLimit({ limit: { context: 0 } })).toBeNull();
    expect(readCatalogContextLimit(undefined)).toBeNull();
  });

  test("distrusts a limit that repeats the response size", () => {
    expect(readCatalogContextLimit({ limit: { context: 16_384, output: 16_384 } })).toBeNull();
    expect(readCatalogContextLimit({ limit: { context: 128_000, output: 128_000 } })).toBe(128_000);
    expect(readCatalogContextLimit({ limit: { context: 16_384, output: 4_096 } })).toBe(16_384);
  });

  test("distrusts a limit the same model already went over", () => {
    const model = { providerID: "cloud", modelID: "m" };
    const messages = [assistant("1", 50_000, model)] as unknown as Messages;
    expect(usageExceedsContext(messages, model, 32_000)).toBe(true);
    expect(usageExceedsContext(messages, model, 200_000)).toBe(false);
    // A larger model's turn says nothing about the smaller one selected now.
    expect(usageExceedsContext(messages, { ...model, modelID: "small" }, 32_000)).toBe(false);
    expect(usageExceedsContext(messages, model, 0)).toBe(false);
  });

  test("flags small and nearly full contexts", () => {
    expect(describeContextStatus(13_697, 16_384)).toEqual({ percent: 84, tooSmall: true, nearlyFull: true });
    expect(describeContextStatus(13_697, 32_768)).toEqual({ percent: 42, tooSmall: false, nearlyFull: false });
    expect(describeContextStatus(100, null)).toEqual({ percent: null, tooSmall: false, nearlyFull: false });
    expect(describeContextStatus(40_000, 32_768).percent).toBe(100);
  });
});

describe("Ollama context", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  function mockOllama(routes: Record<string, unknown>) {
    const calls: { path: string; body: unknown }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      return path in routes ? Response.json(routes[path]) : Response.json({ error: "missing" }, { status: 404 });
    }) as typeof fetch;
    return calls;
  }

  test("reads the context of the loaded model, with or without the latest tag", () => {
    const payload = { models: [{ name: "other:latest", context_length: 1 }, { name: "llama3:latest", context_length: 4096 }] };
    expect(parseLoadedOllamaContext(payload, "llama3")).toEqual({ context: 4096, expiresAt: null });
    expect(parseLoadedOllamaContext(payload, "llama3:8b")).toBeNull();
  });

  test("reads num_ctx and caps it at the model maximum", () => {
    const info = { "llama.context_length": 131072 };
    expect(parseOllamaModelContext({ parameters: "stop  \"x\"\nnum_ctx    32768", model_info: info }))
      .toEqual({ configured: 32768, maximum: 131072 });
    expect(parseOllamaModelContext({ parameters: "num_ctx 999999", model_info: info }).configured).toBe(131072);
    expect(parseOllamaModelContext({ model_info: info })).toEqual({ configured: null, maximum: 131072 });
  });

  test("declares the engine limit only when there is room to compact", () => {
    expect(engineLimitForContext(null)).toBeUndefined();
    expect(engineLimitForContext(16_384)).toBeUndefined();
    expect(engineLimitForContext(32_768)).toEqual({ context: 32_768, output: 8_192 });
    const model = { modelId: "a", modelName: "a", supportsVision: false };
    const config = buildLocalProviderBatchConfig({
      ...model, providerId: "ollama", name: "Ollama", baseURL: "http://localhost:11434/v1", setDefault: false,
      extraModels: [{ ...model, modelId: "b", limit: engineLimitForContext(32_768) }],
    });
    expect(config.models?.a).not.toHaveProperty("limit");
    expect(config.models?.b?.limit).toEqual({ context: 32_768, output: 8_192 });
  });

  test("names variants after the original model", () => {
    expect(ollamaVariantName("qwen3:8b")).toBe("qwen3:8b-rocket-32k");
    expect(ollamaVariantName("qwen3")).toBe("qwen3:rocket-32k");
    expect(ollamaVariantName("qwen3:latest")).toBe("qwen3:rocket-32k");
    expect(ollamaVariantName("host:5000/me/qwen3")).toBe("host:5000/me/qwen3:rocket-32k");
  });

  test("offers the variant only when it would help and the model supports it", () => {
    expect(canCreateOllamaVariant({ limit: 16_384, maximum: 131_072 })).toBe(true);
    expect(canCreateOllamaVariant({ limit: 32_768, maximum: 131_072 })).toBe(false);
    expect(canCreateOllamaVariant({ limit: 4_096, maximum: 8_192 })).toBe(false);
    expect(canCreateOllamaVariant({ limit: null, maximum: null })).toBe(false);
  });

  test("keeps the last loaded context after Ollama unloads the model", async () => {
    mockOllama({ "/api/ps": { models: [{ name: "keep:1b", context_length: 4096 }] }, "/api/show": {} });
    expect((await fetchOllamaContext("keep:1b")).limit).toBe(4096);
    mockOllama({ "/api/ps": { models: [] }, "/api/show": {} });
    expect((await fetchOllamaContext("keep:1b")).limit).toBe(4096);
  });

  test("forgets the context when the model left before its time, as after a restart", async () => {
    const loaded = (expiresAt: number) => ({
      "/api/ps": { models: [{ name: "gone:1b", context_length: 4096, expires_at: new Date(expiresAt).toISOString() }] },
      "/api/show": {},
    });
    const unloaded = { "/api/ps": { models: [] }, "/api/show": {} };
    mockOllama(loaded(Date.now() - 1_000));
    await fetchOllamaContext("gone:1b");
    mockOllama(unloaded);
    expect((await fetchOllamaContext("gone:1b")).limit).toBe(4096);
    mockOllama(loaded(Date.now() + 60_000));
    await fetchOllamaContext("gone:1b");
    mockOllama({ "/api/show": {} });
    expect((await fetchOllamaContext("gone:1b")).limit).toBe(4096);
    mockOllama(unloaded);
    expect((await fetchOllamaContext("gone:1b")).limit).toBeNull();
  });

  test("opens the model to measure its context", async () => {
    const calls = mockOllama({
      "/api/generate": { done: true },
      "/api/ps": { models: [{ name: "new:1b", context_length: 65_536 }] },
      "/api/show": {},
    });
    expect(await measureOllamaContext("new:1b")).toEqual({ limit: 65_536, maximum: null, saved: false });
    expect(calls[0]).toEqual({ path: "/api/generate", body: { model: "new:1b", stream: false } });
  });

  test("creates the variant from the original and keeps vision", async () => {
    const calls = mockOllama({
      "/api/create": { status: "success" },
      "/api/show": { parameters: "num_ctx 32768", capabilities: ["vision"], model_info: { "x.context_length": 262144 } },
    });
    const variant = await createOllamaVariant("qwen3:8b", "http://localhost:11434/v1");
    expect(calls[0]).toEqual({
      path: "/api/create",
      body: { model: "qwen3:8b-rocket-32k", from: "qwen3:8b", parameters: { num_ctx: 32768 }, stream: false },
    });
    expect(variant.modelId).toBe("qwen3:8b-rocket-32k");
    expect(variant.config).toMatchObject({ attachment: true, limit: { context: 32768, output: 8192 } });
  });

  test("surfaces the Ollama error", async () => {
    mockOllama({});
    await expect(createOllamaVariant("qwen3:8b")).rejects.toThrow("missing");
  });
});

describe("/compact", () => {
  type Client = Parameters<typeof runSessionCommand>[0];
  function fakeClient() {
    const calls: string[] = [];
    const client = {
      session: {
        summarize: async (input: { modelID: string }) => { calls.push(`summarize:${input.modelID}`); return { data: true }; },
        command: async (input: { command: string }) => { calls.push(`command:${input.command}`); return { data: {} }; },
      },
      command: { list: async () => ({ data: [{ name: "review" }] }) },
    } as unknown as Client;
    return { client, calls };
  }

  test("runs the engine compaction instead of an unknown command", async () => {
    const { client, calls } = fakeClient();
    const model = { providerID: "ollama", modelID: "m" };
    await runSessionCommand(client, { sessionID: "s", command: { name: "compact", arguments: "" }, model });
    await runSessionCommand(client, { sessionID: "s", command: { name: "review", arguments: "" }, model });
    expect(calls).toEqual(["summarize:m", "command:review"]);
    await expect(runSessionCommand(client, { sessionID: "s", command: { name: "compact", arguments: "" } })).rejects.toThrow();
  });

  test("appears in the command list", async () => {
    expect((await listSessionCommands(fakeClient().client)).map((command) => command.name)).toEqual(["compact", "review"]);
  });
});
