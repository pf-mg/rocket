import { describe, expect, test } from "bun:test";

import {
  applyPromptVariables,
  buildPromptExport,
  extractPromptVariables,
  normalizePromptTags,
  normalizeSavedPrompt,
  parsePromptImport,
  sortPrompts,
  type SavedPrompt,
} from "../src/react-app/domains/prompts/prompt-library";

function prompt(overrides: Partial<SavedPrompt> = {}): SavedPrompt {
  return {
    id: "prompt-a",
    name: "Resumo executivo",
    description: "",
    tags: [],
    content: "Resuma o texto abaixo.",
    favorite: false,
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: null,
    ...overrides,
  };
}

describe("prompt library", () => {
  test("extracts unique variables and applies values", () => {
    const content = "Olá {{cliente}}, resuma {{periodo}} para {{cliente}}.";

    expect(extractPromptVariables(content)).toEqual(["cliente", "periodo"]);
    expect(applyPromptVariables(content, { cliente: "ACME", periodo: "Q4" }))
      .toBe("Olá ACME, resuma Q4 para ACME.");
  });

  test("normalizes imported prompts and drops invalid entries", () => {
    const parsed = parsePromptImport({
      version: 1,
      prompts: [
        { id: "a", name: "  Análise  ", content: "Analise {{tema}}", tags: [" Cliente ", "cliente", "#Q4"] },
        { name: "", content: "sem nome" },
        { name: "Vazio", content: "   " },
      ],
    }, 100);

    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      id: "a",
      name: "Análise",
      tags: ["Cliente", "Q4"],
      createdAt: 100,
    });
  });

  test("exports a versioned JSON document", () => {
    const exported = buildPromptExport([prompt()], new Date("2026-12-03T12:00:00.000Z"));

    expect(exported.version).toBe(1);
    expect(exported.exportedAt).toBe("2026-12-03T12:00:00.000Z");
    expect(exported.prompts).toHaveLength(1);
  });

  test("sorts favorites first, then recents, then recently updated", () => {
    const sorted = sortPrompts([
      prompt({ id: "old", name: "Old", updatedAt: 1 }),
      prompt({ id: "recent", name: "Recent", lastUsedAt: 10 }),
      prompt({ id: "favorite", name: "Favorite", favorite: true, updatedAt: 2 }),
      prompt({ id: "newer", name: "Newer", updatedAt: 5 }),
    ]);

    expect(sorted.map((entry) => entry.id)).toEqual(["favorite", "recent", "newer", "old"]);
  });

  test("normalizes tags and rejects empty prompts", () => {
    expect(normalizePromptTags(" a, b, A, #c ")).toEqual(["a", "b", "c"]);
    expect(normalizeSavedPrompt({ name: "", content: "x" })).toBeNull();
    expect(normalizeSavedPrompt({ name: "X", content: " " })).toBeNull();
  });
});
