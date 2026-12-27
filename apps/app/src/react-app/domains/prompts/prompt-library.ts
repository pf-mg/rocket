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
  variables: PromptVariable[];
  favorite: boolean;
  usageCount: number;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
};

export type SavedPromptInput = {
  name: string;
  description?: string;
  tags?: string[];
  content: string;
  variables?: PromptVariable[];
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
  label: string;
  type: PromptVariableType;
  options: string[];
  required: boolean;
  defaultValue: string;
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
  return {
    name,
    label: name,
    type,
    options: type === "select" ? options : [],
    required: true,
    defaultValue: "",
  };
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

const PROMPT_VARIABLE_TYPES = new Set<PromptVariableType>([
  "text",
  "textarea",
  "number",
  "select",
  "boolean",
]);

export function normalizePromptVariables(value: unknown): PromptVariable[] {
  if (!Array.isArray(value)) return [];

  const seen = new Set<string>();
  const variables: PromptVariable[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;

    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const key = normalizeVariableText(name);
    if (!name || seen.has(key)) continue;

    const rawType = typeof record.type === "string" ? record.type : "text";
    const type = PROMPT_VARIABLE_TYPES.has(rawType as PromptVariableType)
      ? rawType as PromptVariableType
      : "text";
    const options = type === "select" ? splitPromptOptions(
      Array.isArray(record.options)
        ? record.options.filter((option): option is string => typeof option === "string").join("/")
        : typeof record.options === "string"
          ? record.options
          : "",
    ) : [];

    seen.add(key);
    variables.push({
      name,
      label: typeof record.label === "string" && record.label.trim() ? record.label.trim() : name,
      type,
      options,
      required: record.required !== false,
      defaultValue: typeof record.defaultValue === "string" ? record.defaultValue : "",
    });
  }
  return variables;
}

export function syncPromptVariables(
  existing: PromptVariable[],
  detected: PromptVariable[],
  removeMissing = true,
): PromptVariable[] {
  const byKey = new Map(existing.map((variable) => [normalizeVariableText(variable.name), variable]));
  const matched = new Set<string>();

  const resolved = detected.map((fallback) => {
    const key = normalizeVariableText(fallback.name);
    const current = byKey.get(key);
    if (!current) return fallback;

    matched.add(key);
    const type = current.type === "select" && current.options.length === 0
      ? fallback.type
      : current.type;
    return {
      ...current,
      name: fallback.name,
      label: current.label || fallback.name,
      type,
      options: type === "select" ? current.options : [],
    };
  });

  if (removeMissing) return resolved;
  return [
    ...resolved,
    ...existing.filter((variable) => !matched.has(normalizeVariableText(variable.name))),
  ];
}

export function resolvePromptVariables(prompt: {
  content: string;
  variables?: PromptVariable[];
}): PromptVariable[] {
  const detected = parsePromptVariables(prompt.content);
  const stored = normalizePromptVariables(prompt.variables);
  const byKey = new Map(detected.map((variable) => [normalizeVariableText(variable.name), variable]));
  const resolved: PromptVariable[] = [];

  for (const variable of stored) {
    const key = normalizeVariableText(variable.name);
    const fallback = byKey.get(key);
    if (!fallback) continue;

    resolved.push({
      ...fallback,
      ...variable,
      name: fallback.name,
      type: variable.type === "select" && variable.options.length === 0 ? fallback.type : variable.type,
      options: variable.type === "select" && variable.options.length > 0
        ? variable.options
        : fallback.options,
    });
    byKey.delete(key);
  }

  resolved.push(...byKey.values());
  return resolved;
}

/**
 * `{{arquivo}}` cites the current file in a batch. A saved prompt may use the
 * same name for a variable of its own, so filling it in stays possible.
 */
export function isBatchFileVariable(variable: Pick<PromptVariable, "name">): boolean {
  return normalizeVariableText(variable.name) === "arquivo";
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
    variables: normalizePromptVariables(record.variables),
    favorite: record.favorite === true,
    usageCount: typeof record.usageCount === "number" && Number.isFinite(record.usageCount)
      ? Math.max(0, Math.floor(record.usageCount))
      : 0,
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

export type PromptDuplicateMatch = {
  prompt: SavedPrompt;
  field: "name" | "content";
};

function normalizePromptComparable(value: string) {
  return normalizeVariableText(value.replace(/\s+/g, " "));
}

export function findPromptDuplicate(
  prompts: SavedPrompt[],
  input: { name: string; content: string },
  excludeId?: string,
): PromptDuplicateMatch | null {
  const name = normalizePromptComparable(input.name);
  const content = normalizePromptComparable(input.content);

  for (const prompt of prompts) {
    if (prompt.id === excludeId) continue;
    if (name && normalizePromptComparable(prompt.name) === name) {
      return { prompt, field: "name" };
    }
  }
  for (const prompt of prompts) {
    if (prompt.id === excludeId) continue;
    if (content && normalizePromptComparable(prompt.content) === content) {
      return { prompt, field: "content" };
    }
  }
  return null;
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
