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

export type PromptVariableType = "text" | "textarea" | "number" | "select" | "boolean";

export type PromptVariable = {
  name: string;
  type: PromptVariableType;
  options: string[];
};

const VARIABLE_EXPRESSION_SOURCE = "{{\\s*([^{}]+?)\\s*}}";

function normalizeVariableText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function splitPromptOptions(value: string): string[] {
  const seen = new Set<string>();
  const options: string[] = [];
  for (const part of value.split("/")) {
    const option = part.trim();
    const key = normalizeVariableText(option);
    if (!option || seen.has(key)) continue;
    seen.add(key);
    options.push(option);
  }
  return options;
}

function inferPromptVariableType(name: string, options: string[]): PromptVariableType {
  if (options.length > 0) return "select";

  const normalized = normalizeVariableText(name);
  if (/^(numero|numero de|qtd|quantidade|quantos|quantas|total)\b/.test(normalized)) {
    return "number";
  }
  if (/^(texto|descricao|detalhes|observacoes|justificativa|comentario|resumo|contexto)\b/.test(normalized)) {
    return "textarea";
  }
  if (
    /(sim\/nao|sim ou nao)/.test(normalized)
    || (
      /\?\s*$/.test(name.trim())
      && /^(fazer|confirmar|deseja|incluir|usar|ativar|aplicar|gerar|enviar)\b/.test(normalized)
    )
  ) {
    return "boolean";
  }
  return "text";
}

function parsePromptVariableExpression(expression: string): PromptVariable | null {
  const raw = expression.trim();
  if (!raw) return null;

  let name = raw;
  let options: string[] = [];
  let explicitType: PromptVariableType | null = null;

  const pipeIndex = raw.indexOf("|");
  if (pipeIndex >= 0) {
    name = raw.slice(0, pipeIndex).trim();
    options = splitPromptOptions(raw.slice(pipeIndex + 1));
  } else {
    const colonIndex = raw.indexOf(":");
    if (colonIndex >= 0) {
      const left = raw.slice(0, colonIndex).trim();
      const right = raw.slice(colonIndex + 1).trim();
      const normalizedRight = normalizeVariableText(right);

      if (normalizedRight.startsWith("select=")) {
        name = left;
        explicitType = "select";
        options = splitPromptOptions(right.slice("select=".length));
      } else if (["number", "numero", "num"].includes(normalizedRight)) {
        name = left;
        explicitType = "number";
      } else if (["textarea", "texto", "long"].includes(normalizedRight)) {
        name = left;
        explicitType = "textarea";
      } else if (["boolean", "bool", "sim-nao", "sim/nao"].includes(normalizedRight)) {
        name = left;
        explicitType = "boolean";
      } else if (right.includes("/")) {
        name = left;
        explicitType = "select";
        options = splitPromptOptions(right);
      } else {
        name = left;
      }
    }
  }

  name = name.trim();
  if (!name) return null;
  if (options.length > 0) explicitType = "select";

  const type = explicitType ?? inferPromptVariableType(name, options);
  return { name, type, options: type === "select" ? options : [] };
}

export function parsePromptVariables(content: string): PromptVariable[] {
  const variables: PromptVariable[] = [];
  const seen = new Set<string>();

  for (const match of content.matchAll(new RegExp(VARIABLE_EXPRESSION_SOURCE, "g"))) {
    const parsed = parsePromptVariableExpression(match[1] ?? "");
    if (!parsed) continue;

    const key = normalizeVariableText(parsed.name);
    if (seen.has(key)) continue;
    seen.add(key);
    variables.push(parsed);
  }

  return variables;
}

export function extractPromptVariables(content: string): string[] {
  return parsePromptVariables(content).map((variable) => variable.name);
}

export function applyPromptVariables(content: string, values: Record<string, string>): string {
  return content.replace(new RegExp(VARIABLE_EXPRESSION_SOURCE, "g"), (match, expression: string) => {
    const parsed = parsePromptVariableExpression(expression);
    if (!parsed) return match;
    const value = values[parsed.name];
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
