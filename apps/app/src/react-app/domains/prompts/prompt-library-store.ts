import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  buildPromptExport,
  MAX_PROMPT_CONTENT_LENGTH,
  MAX_PROMPT_DESCRIPTION_LENGTH,
  MAX_PROMPT_NAME_LENGTH,
  MAX_SAVED_PROMPTS,
  normalizePromptTags,
  normalizePromptVariables,
  normalizeSavedPrompt,
  parsePromptImport,
  sortPrompts,
  type SavedPrompt,
  type SavedPromptInput,
} from "./prompt-library";

export const PERSISTED_PROMPT_LIBRARY_KEY = "openwork:prompts:v1";

type PromptLibraryStore = {
  prompts: SavedPrompt[];
  createPrompt: (input: SavedPromptInput) => SavedPrompt | null;
  updatePrompt: (id: string, input: Partial<SavedPromptInput>) => void;
  deletePrompt: (id: string) => void;
  duplicatePrompt: (id: string) => SavedPrompt | null;
  toggleFavorite: (id: string) => void;
  markUsed: (id: string) => void;
  importPrompts: (serialized: string) => { imported: number; total: number };
  exportPrompts: () => string;
};

function promptId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `prompt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function cleanInput(input: SavedPromptInput, fallbackName = "") {
  const name = (input.name ?? "").trim().slice(0, MAX_PROMPT_NAME_LENGTH) || fallbackName;
  const content = (input.content ?? "").slice(0, MAX_PROMPT_CONTENT_LENGTH);
  if (!name || !content.trim()) return null;

  return {
    name,
    content,
    description: (input.description ?? "").trim().slice(0, MAX_PROMPT_DESCRIPTION_LENGTH),
    tags: normalizePromptTags(input.tags),
    variables: normalizePromptVariables(input.variables),
    favorite: input.favorite === true,
  };
}

function sortPromptList(prompts: SavedPrompt[]) {
  return sortPrompts(prompts).slice(0, MAX_SAVED_PROMPTS);
}

export const usePromptLibraryStore = create<PromptLibraryStore>()(
  persist(
    (set, get) => ({
      prompts: [],

      createPrompt: (input) => {
        const clean = cleanInput(input);
        if (!clean) return null;

        const now = Date.now();
        const prompt: SavedPrompt = {
          id: promptId(),
          ...clean,
          usageCount: 0,
          createdAt: now,
          updatedAt: now,
          lastUsedAt: null,
        };
        set((state) => ({ prompts: sortPromptList([prompt, ...state.prompts]) }));
        return prompt;
      },

      updatePrompt: (id, input) => {
        const target = get().prompts.find((prompt) => prompt.id === id);
        if (!target) return;

        const clean = cleanInput({
          name: input.name ?? target.name,
          description: input.description ?? target.description,
          tags: input.tags ?? target.tags,
          content: input.content ?? target.content,
          variables: input.variables ?? target.variables,
          favorite: input.favorite ?? target.favorite,
        });
        if (!clean) return;

        set((state) => ({
          prompts: sortPromptList(state.prompts.map((prompt) =>
            prompt.id === id
              ? { ...prompt, ...clean, updatedAt: Date.now() }
              : prompt,
          )),
        }));
      },

      deletePrompt: (id) => {
        set((state) => ({ prompts: state.prompts.filter((prompt) => prompt.id !== id) }));
      },

      duplicatePrompt: (id) => {
        const source = get().prompts.find((prompt) => prompt.id === id);
        if (!source) return null;

        const now = Date.now();
        const copy: SavedPrompt = {
          ...source,
          id: promptId(),
          name: `${source.name} (cópia)`.slice(0, MAX_PROMPT_NAME_LENGTH),
          favorite: false,
          usageCount: 0,
          createdAt: now,
          updatedAt: now,
          lastUsedAt: null,
        };
        set((state) => ({ prompts: sortPromptList([copy, ...state.prompts]) }));
        return copy;
      },

      toggleFavorite: (id) => {
        set((state) => ({
          prompts: sortPromptList(state.prompts.map((prompt) =>
            prompt.id === id
              ? { ...prompt, favorite: !prompt.favorite, updatedAt: Date.now() }
              : prompt,
          )),
        }));
      },

      markUsed: (id) => {
        set((state) => ({
          prompts: sortPromptList(state.prompts.map((prompt) =>
            prompt.id === id
              ? {
                ...prompt,
                usageCount: prompt.usageCount + 1,
                lastUsedAt: Date.now(),
              }
              : prompt,
          )),
        }));
      },

      importPrompts: (serialized) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(serialized.replace(/^\uFEFF/, ""));
        } catch {
          throw new Error("Invalid prompt library JSON.");
        }

        const imported = parsePromptImport(parsed);
        if (imported.length === 0) {
          throw new Error("No valid prompts found in this file.");
        }

        set((state) => {
          const byId = new Map(state.prompts.map((prompt) => [prompt.id, prompt]));
          for (const prompt of imported) {
            byId.set(prompt.id, prompt);
          }
          return { prompts: sortPromptList(Array.from(byId.values())) };
        });

        return { imported: imported.length, total: get().prompts.length };
      },

      exportPrompts: () => JSON.stringify(buildPromptExport(get().prompts), null, 2),
    }),
    {
      name: PERSISTED_PROMPT_LIBRARY_KEY,
      storage: createJSONStorage(() => localStorage),
      version: 1,
      partialize: (state) => ({ prompts: state.prompts }),
      merge: (persisted, current) => {
        const raw = persisted && typeof persisted === "object"
          ? Reflect.get(persisted, "prompts")
          : undefined;
        const prompts = Array.isArray(raw)
          ? raw
            .map((value) => normalizeSavedPrompt(value))
            .filter((value): value is SavedPrompt => value !== null)
          : [];
        return { ...current, prompts: sortPromptList(prompts) };
      },
    },
  ),
);
