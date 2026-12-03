export const PROMPT_LIBRARY_VERSION = 1;
export const MAX_SAVED_PROMPTS = 500;
export const MAX_PROMPT_CONTENT_LENGTH = 200_000;
export const MAX_PROMPT_NAME_LENGTH = 120;
export const MAX_PROMPT_DESCRIPTION_LENGTH = 500;
export const MAX_PROMPT_TAGS = 12;

export type SavedPrompt = {
  id: string;
  name: string;
  description: string;
  tags: string[];
  content: string;
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
};

export type SavedPromptInput = {
  name: string;
  description?: string;
  tags?: string[];
  content: string;
  favorite?: boolean;
};

export type PromptImportDocument = {
  version: number;
  exportedAt?: string;
  prompts: SavedPrompt[];
};

function nowValue(fallback = Date.now()) {
  return fallback;
}

function newPromptId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `prompt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizePromptTags(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];

  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const tag = entry.trim().replace(/^#/, "").slice(0, 32);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= MAX_PROMPT_TAGS) break;
  }
  return tags;
}

export function extractPromptVariables(content: string): string[] {
  const variables: string[] = [];
  const seen = new Set<string>();
  for (const match of content.matchAll(/{{\s*([A-Za-z0-9_.-]+)\s*}}/g)) {
    const name = match[1]?.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    variables.push(name);
  }
  return variables;
}

export function applyPromptVariables(content: string, values: Record<string, string>): string {
  return content.replace(/{{\s*([A-Za-z0-9_.-]+)\s*}}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : value;
  });
}

export function promptSearchText(prompt: SavedPrompt): string {
  return [
    prompt.name,
    prompt.description,
    prompt.tags.join(" "),
    prompt.content.slice(0, 20_000),
  ].filter(Boolean).join(" ");
}

export function normalizeSavedPrompt(value: unknown, fallbackNow = nowValue()): SavedPrompt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const record = value as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim().slice(0, MAX_PROMPT_NAME_LENGTH) : "";
  const content = typeof record.content === "string"
    ? record.content.slice(0, MAX_PROMPT_CONTENT_LENGTH)
    : "";
  if (!name || !content.trim()) return null;

  const createdAt = typeof record.createdAt === "number" && Number.isFinite(record.createdAt)
    ? record.createdAt
    : fallbackNow;
  const updatedAt = typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt)
    ? record.updatedAt
    : createdAt;
  const lastUsedAt = typeof record.lastUsedAt === "number" && Number.isFinite(record.lastUsedAt)
    ? record.lastUsedAt
    : null;

  return {
    id: typeof record.id === "string" && record.id.trim() ? record.id.trim() : newPromptId(),
    name,
    description: typeof record.description === "string"
      ? record.description.trim().slice(0, MAX_PROMPT_DESCRIPTION_LENGTH)
      : "",
    tags: normalizePromptTags(record.tags),
    content,
    favorite: record.favorite === true,
    createdAt,
    updatedAt,
    lastUsedAt,
  };
}

export function parsePromptImport(value: unknown, fallbackNow = nowValue()): SavedPrompt[] {
  const rawPrompts = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray(Reflect.get(value, "prompts"))
      ? Reflect.get(value, "prompts") as unknown[]
      : [];

  const prompts: SavedPrompt[] = [];
  const seenIds = new Set<string>();
  for (const raw of rawPrompts) {
    const prompt = normalizeSavedPrompt(raw, fallbackNow);
    if (!prompt) continue;
    if (seenIds.has(prompt.id)) {
      prompt.id = newPromptId();
    }
    seenIds.add(prompt.id);
    prompts.push(prompt);
    if (prompts.length >= MAX_SAVED_PROMPTS) break;
  }
  return prompts;
}

export function buildPromptExport(prompts: SavedPrompt[], exportedAt = new Date()): PromptImportDocument {
  return {
    version: PROMPT_LIBRARY_VERSION,
    exportedAt: exportedAt.toISOString(),
    prompts,
  };
}

export function sortPrompts(prompts: SavedPrompt[]): SavedPrompt[] {
  return [...prompts].sort((left, right) => {
    if (left.favorite !== right.favorite) return left.favorite ? -1 : 1;
    const leftRecent = left.lastUsedAt ?? 0;
    const rightRecent = right.lastUsedAt ?? 0;
    if (leftRecent !== rightRecent) return rightRecent - leftRecent;
    if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt;
    return left.name.localeCompare(right.name);
  });
}
