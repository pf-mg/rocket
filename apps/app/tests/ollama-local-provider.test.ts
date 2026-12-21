import { describe, expect, test } from "bun:test";

import {
  buildLocalProviderBatchConfig,
  buildLocalProviderConfig,
  combineLocalProviderBlocks,
  fetchOllamaModelSupportsVision,
  installedOllamaModelIds,
  mergeLocalProviderBlock,
  parseOllamaVisionCapability,
  replaceLocalProviderBlock,
  type LocalProviderInstallInput,
} from "../src/react-app/domains/settings/openai-image-extension";

function providerInput(supportsVision: boolean): LocalProviderInstallInput {
  return {
    providerId: "ollama",
    name: "Ollama (local)",
    baseURL: "http://localhost:11434/v1",
    modelId: "llava:latest",
    modelName: "llava:latest",
    setDefault: true,
    supportsVision,
  };
}

describe("Ollama local provider config", () => {
  test("parses vision capabilities from /api/show payloads", () => {
    expect(parseOllamaVisionCapability({ capabilities: ["completion", "vision"] })).toBe(true);
    expect(parseOllamaVisionCapability({ capabilities: ["completion"] })).toBe(false);
    expect(parseOllamaVisionCapability({ capabilities: ["completion", "pdf"] })).toBe(false);
  });

  test("treats /api/show failures as non-vision", async () => {
    const originalFetch = globalThis.fetch;
    const failingFetch: typeof fetch = () => Promise.reject(new Error("offline"));
    globalThis.fetch = failingFetch;
    try {
      expect(await fetchOllamaModelSupportsVision("llava:latest", "http://localhost:11434/v1")).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("vision models declare text and image input without PDF support", () => {
    const config = buildLocalProviderConfig(providerInput(true));
    const model = config.models?.["llava:latest"];
    const inputModalities = model?.modalities?.input ?? [];

    expect(model?.attachment).toBe(true);
    expect(inputModalities).toEqual(["text", "image"]);
    expect(inputModalities).not.toContain("pdf");
  });

  test("non-vision models stay text-only without PDF support", () => {
    const config = buildLocalProviderConfig(providerInput(false));
    const model = config.models?.["llava:latest"];
    const inputModalities = model?.modalities?.input ?? [];

    expect(model?.attachment).toBe(false);
    expect(inputModalities).toEqual(["text"]);
    expect(inputModalities).not.toContain("pdf");
  });

  test("reads installed models from the Ollama provider block only", () => {
    expect(installedOllamaModelIds([
      {
        id: "ollama",
        models: {
          "qwen35_4b:latest": {},
          "gemma4:e4b-mlx": {},
          "lfm3-omni:latest": {},
        },
      },
      { id: "openai", models: { "gpt-5": {} } },
    ])).toEqual(["gemma4:e4b-mlx", "lfm3-omni:latest", "qwen35_4b:latest"]);

    expect(installedOllamaModelIds([{ id: "openai", models: { "gpt-5": {} } }])).toEqual([]);
  });
});

describe("local provider model merge", () => {
  test("keeps already-installed models when adding another", () => {
    const fresh = buildLocalProviderConfig({ ...providerInput(false), modelId: "qwen3:32b", modelName: "Qwen 3" });
    const merged = mergeLocalProviderBlock(
      { npm: "@ai-sdk/openai-compatible", models: { "llama3.1:8b": { name: "Llama" } } },
      fresh,
    );

    expect(merged.models).toMatchObject({
      "llama3.1:8b": { name: "Llama" },
      "qwen3:32b": { name: "Qwen 3" },
    });
  });

  test("fresh entries win on id conflict and garbage input stays fresh", () => {
    const fresh = buildLocalProviderConfig({ ...providerInput(false), modelId: "m", modelName: "Fresh" });
    const conflicted = mergeLocalProviderBlock(
      { models: { m: { name: "Stale" } } },
      fresh,
    );

    expect(conflicted.models).toMatchObject({ m: { name: "Fresh" } });
    expect(mergeLocalProviderBlock(null, fresh)).toEqual(fresh);
    expect(mergeLocalProviderBlock({ models: null }, fresh)).toEqual(fresh);
  });

  test("combines provider blocks across global file and runtime config sources", () => {
    const combined = combineLocalProviderBlocks(
      {
        npm: "@ai-sdk/openai-compatible",
        options: { baseURL: "http://localhost:11434/v1" },
        models: {
          "from-file": { name: "From file" },
          shared: { name: "Stale" },
        },
      },
      {
        options: { baseURL: "http://127.0.0.1:11434/v1" },
        models: {
          "from-runtime": { name: "From runtime" },
          shared: { name: "Runtime" },
        },
      },
    ) as { options: Record<string, unknown>; models: Record<string, { name: string }> };

    expect(combined.options.baseURL).toBe("http://127.0.0.1:11434/v1");
    expect(combined.models).toEqual({
      "from-file": { name: "From file" },
      "from-runtime": { name: "From runtime" },
      shared: { name: "Runtime" },
    });
    expect(combineLocalProviderBlocks(null, undefined)).toBeNull();
  });
});

describe("local provider edit", () => {
  test("replaces the model set while preserving metadata of kept models", () => {
    const fresh = buildLocalProviderBatchConfig({
      ...providerInput(false),
      modelId: "qwen3:32b",
      modelName: "Qwen 3",
      extraModels: [{ modelId: "new-model", modelName: "New", supportsVision: false }],
    });
    const replaced = replaceLocalProviderBlock(
      {
        npm: "@ai-sdk/openai-compatible",
        models: {
          "qwen3:32b": { name: "Qwen 3", attachment: true, modalities: { input: ["text", "image"], output: ["text"] } },
          "old-model": { name: "Old" },
        },
      },
      fresh,
      ["qwen3:32b", "new-model"],
    );

    expect(replaced.name).toBe("Ollama (local)");
    expect(replaced.models).toEqual({
      "qwen3:32b": { name: "Qwen 3", attachment: true, modalities: { input: ["text", "image"], output: ["text"] } },
      "new-model": { name: "New", attachment: false, modalities: { input: ["text"], output: ["text"] } },
    });
  });

  test("falls back to the fresh block when there is nothing to preserve", () => {
    const fresh = buildLocalProviderConfig(providerInput(false));
    expect(replaceLocalProviderBlock(null, fresh, ["llava:latest"])).toEqual(fresh);
  });
});

describe("local provider batch install", () => {
  test("packs the main model plus extras in one provider block", () => {
    const config = buildLocalProviderBatchConfig({
      ...providerInput(false),
      modelId: "qwen3:32b",
      modelName: "Qwen 3",
      extraModels: [
        { modelId: "llama3.1:8b", modelName: "Llama", supportsVision: false },
        { modelId: "  ", modelName: "Blank", supportsVision: false },
        { modelId: "qwen3:32b", modelName: "Dupe", supportsVision: false },
      ],
    });

    expect(config.models).toMatchObject({
      "qwen3:32b": { name: "Qwen 3" },
      "llama3.1:8b": { name: "Llama" },
    });
    expect(Object.keys(config.models ?? {})).toHaveLength(2);
  });

  test("batch without extras equals the single install", () => {
    const input = providerInput(false);
    expect(buildLocalProviderBatchConfig(input)).toEqual(buildLocalProviderConfig(input));
  });
});
