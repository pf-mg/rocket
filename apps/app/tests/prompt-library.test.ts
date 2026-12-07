import { describe, expect, test } from "bun:test";

import {
  applyPromptVariables,
  buildPromptExport,
  extractPromptVariables,
  findPromptDuplicate,
  normalizePromptTags,
  normalizeSavedPrompt,
  parsePromptImport,
  parsePromptVariables,
  resolvePromptVariables,
  syncPromptVariables,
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
    variables: [],
    favorite: false,
    usageCount: 0,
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

  test("supports accented names, spaces, and inferred field types", () => {
    const content = [
      "Cliente: {{cliente}}",
      "Páginas: {{Número de páginas}}",
      "Descrição: {{Descrição do projeto}}",
      "Setor: {{setor|Comercial/Operações/TI}}",
      "Setor dois: {{setorDois:Comercial/Operações/TI}}",
      "Backup: {{Fazer backup? (sim/não)}}",
      "Qtd: {{quantidade:number}}",
      "Obs: {{observacoes:textarea}}",
      "Confirma: {{confirmar:boolean}}",
    ].join("\n");

    expect(parsePromptVariables(content).map((variable) => [variable.name, variable.type])).toEqual([
      ["cliente", "text"],
      ["Número de páginas", "number"],
      ["Descrição do projeto", "textarea"],
      ["setor", "select"],
      ["setorDois", "select"],
      ["Fazer backup? (sim/não)", "boolean"],
      ["quantidade", "number"],
      ["observacoes", "textarea"],
      ["confirmar", "boolean"],
    ]);
    expect(parsePromptVariables(content)[3]?.options).toEqual(["Comercial", "Operações", "TI"]);
  });

  test("applies values to annotated tokens and accented names", () => {
    const content = "Olá {{Cliente principal}}, use {{setor|A/B}} com {{quantidade:number}} itens.";

    expect(applyPromptVariables(content, {
      "Cliente principal": "ACME",
      setor: "B",
      quantidade: "3",
    })).toBe("Olá ACME, use B com 3 itens.");
  });

  test("resolves stored variable metadata over parsed syntax", () => {
    const resolved = resolvePromptVariables({
      content: "Olá {{cliente}}, páginas: {{Número de páginas}}",
      variables: [
        {
          name: "cliente",
          label: "Cliente principal",
          type: "textarea",
          options: [],
          required: false,
          defaultValue: "ACME",
        },
        {
          name: "Número de páginas",
          label: "Páginas",
          type: "number",
          options: [],
          required: true,
          defaultValue: "10",
        },
      ],
    });

    expect(resolved).toMatchObject([
      { name: "cliente", label: "Cliente principal", type: "textarea", required: false, defaultValue: "ACME" },
      { name: "Número de páginas", label: "Páginas", type: "number", required: true, defaultValue: "10" },
    ]);
  });

  test("syncs detected variables while preserving edited metadata", () => {
    const synced = syncPromptVariables([
      {
        name: "setor",
        label: "Setor",
        type: "select",
        options: ["Comercial", "TI"],
        required: true,
        defaultValue: "TI",
      },
    ], parsePromptVariables("Setor: {{setor}}, cliente: {{cliente}}"));

    expect(synced.map((variable) => variable.name)).toEqual(["setor", "cliente"]);
    expect(synced[0]).toMatchObject({
      label: "Setor",
      type: "select",
      options: ["Comercial", "TI"],
      defaultValue: "TI",
    });
    expect(synced[1]).toMatchObject({ name: "cliente", type: "text" });
  });

  test("finds duplicates by normalized name or content, ignoring the edited prompt", () => {
    const existing = [
      prompt({ id: "a", name: "Resumo  Executivo", content: "Texto A" }),
      prompt({ id: "b", name: "Análise", content: "Texto B" }),
    ];

    expect(findPromptDuplicate(existing, { name: "resumo executivo", content: "Outro" }))
      .toMatchObject({ prompt: { id: "a" }, field: "name" });
    expect(findPromptDuplicate(existing, { name: "Novo", content: "texto   b" }))
      .toMatchObject({ prompt: { id: "b" }, field: "content" });
    expect(findPromptDuplicate(existing, { name: "Resumo Executivo", content: "Texto A" }, "a"))
      .toBeNull();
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
