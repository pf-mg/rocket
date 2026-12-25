import { expect, test } from "bun:test";

import {
  buildProviderModelsConfig,
  normalizeProviderModelList,
} from "./provider-model-catalog.js";

test("normalizes OpenAI-compatible aliases, display names and capabilities", () => {
  const models = normalizeProviderModelList({
    data: [
      { id: "provedor_Modelo_A", name: "Modelo A", max_input_tokens: 200_000, max_output_tokens: 8_192 },
      {
        id: "provedor_Modelo_Dev",
        display_name: "Modelo Dev",
        info: { meta: { capabilities: { vision: true } } },
        max_input_tokens: 524_288,
      },
      { id: "provedor_Modelo_A", name: "Duplicate should be ignored" },
      { object: "model" },
    ],
  });

  expect(models).toEqual([
    { id: "provedor_Modelo_A", name: "Modelo A", context: 200_000, output: 8_192 },
    { id: "provedor_Modelo_Dev", name: "Modelo Dev", vision: true, context: 524_288 },
  ]);
});

test("accepts a bare array and legacy models envelopes", () => {
  expect(normalizeProviderModelList([{ id: "llm", model: "legacy" }])).toEqual([
    { id: "llm", name: "llm" },
  ]);
  expect(normalizeProviderModelList({ models: [{ id: "qwen" }] })).toEqual([
    { id: "qwen", name: "qwen" },
  ]);
});

test("replaces stale aliases but preserves metadata of surviving models", () => {
  const models = buildProviderModelsConfig(
    [{ id: "novo-alias", name: "Novo Alias" }],
    {
      "modelo-antigo": { name: "modelo-antigo" },
      "novo-alias": {
        name: "Nome antigo",
        attachment: true,
        modalities: { input: ["text", "image"], output: ["text"] },
      },
    },
  );

  expect(models).toEqual({
    "novo-alias": {
      name: "Novo Alias",
      attachment: true,
      modalities: { input: ["text", "image"], output: ["text"] },
    },
  });
});

test("new models carry vision and context limits from the live catalog", () => {
  const models = buildProviderModelsConfig(
    [{ id: "visao", name: "Visão", vision: true, context: 500_000, output: 16_000 }],
    {},
  );

  expect(models).toEqual({
    visao: {
      name: "Visão",
      attachment: true,
      modalities: { input: ["text", "image"], output: ["text"] },
      limit: { context: 500_000, output: 16_000 },
    },
  });
});

test("an unknown context is never guessed from the response size", () => {
  const model = { id: "nuvem", name: "Nuvem", output: 8_192 };
  const unknown = { limit: { context: 0, output: 8_192 } };
  expect(buildProviderModelsConfig([model], undefined).nuvem).toMatchObject(unknown);
  expect(buildProviderModelsConfig([{ id: "a", name: "A" }], undefined).a).not.toHaveProperty("limit");
  // Repairs what an earlier version stored, and keeps a limit set by hand.
  expect(buildProviderModelsConfig([model], { nuvem: { limit: { context: 8_192, output: 8_192 } } }).nuvem)
    .toMatchObject(unknown);
  expect(buildProviderModelsConfig([model], { nuvem: { limit: { context: 64_000, output: 8_192 } } }).nuvem)
    .toMatchObject({ limit: { context: 64_000, output: 8_192 } });
});

test("a missing output limit leaves room for the conversation", () => {
  const limitFor = (context: number) => buildProviderModelsConfig([{ id: "a", name: "A", context }], undefined).a;
  expect(limitFor(32_768)).toMatchObject({ limit: { context: 32_768, output: 8_192 } });
  expect(limitFor(200_000)).toMatchObject({ limit: { context: 200_000, output: 32_000 } });
});
