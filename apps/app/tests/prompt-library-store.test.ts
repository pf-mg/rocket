import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ url: "http://localhost/" });

const { usePromptLibraryStore } = await import(
  "../src/react-app/domains/prompts/prompt-library-store"
);

afterAll(() => {
  GlobalRegistrator.unregister();
});

describe("prompt library store", () => {
  beforeEach(() => {
    window.localStorage.clear();
    usePromptLibraryStore.setState({ prompts: [] });
  });

  test("creates, updates, favorites, duplicates, and deletes prompts", () => {
    const store = usePromptLibraryStore.getState();
    const created = store.createPrompt({
      name: "  Resumo  ",
      description: "Resumo executivo",
      tags: ["cliente", "#cliente", "Q4"],
      content: "Resuma {{texto}}.",
    });

    expect(created).not.toBeNull();
    expect(created).toMatchObject({
      name: "Resumo",
      tags: ["cliente", "Q4"],
      favorite: false,
    });

    store.toggleFavorite(created!.id);
    expect(usePromptLibraryStore.getState().prompts[0]?.favorite).toBe(true);

    store.updatePrompt(created!.id, { name: "Resumo curto" });
    expect(usePromptLibraryStore.getState().prompts[0]?.name).toBe("Resumo curto");

    store.markUsed(created!.id);
    expect(usePromptLibraryStore.getState().prompts[0]?.lastUsedAt).toBeNumber();
    expect(usePromptLibraryStore.getState().prompts[0]?.usageCount).toBe(1);

    const copy = store.duplicatePrompt(created!.id);
    expect(copy?.name).toContain("cópia");
    expect(copy?.usageCount).toBe(0);
    expect(usePromptLibraryStore.getState().prompts).toHaveLength(2);

    store.deletePrompt(created!.id);
    expect(usePromptLibraryStore.getState().prompts).toHaveLength(1);
  });

  test("exports and imports a prompt library document", () => {
    const store = usePromptLibraryStore.getState();
    store.createPrompt({
      name: "Análise",
      content: "Analise {{tema}}.",
      variables: [{
        name: "tema",
        label: "Tema",
        type: "select",
        options: ["Financeiro", "Operacional"],
        required: true,
        defaultValue: "Financeiro",
      }],
    });

    const serialized = store.exportPrompts();
    expect(JSON.parse(serialized).version).toBe(1);

    usePromptLibraryStore.setState({ prompts: [] });
    const result = usePromptLibraryStore.getState().importPrompts(serialized);

    expect(result.imported).toBe(1);
    expect(usePromptLibraryStore.getState().prompts[0]).toMatchObject({
      name: "Análise",
      variables: [{
        name: "tema",
        label: "Tema",
        type: "select",
        options: ["Financeiro", "Operacional"],
        required: true,
        defaultValue: "Financeiro",
      }],
    });
  });
});
