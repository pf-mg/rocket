import { basename, join } from "node:path";

import type { TemplateDraft, TemplateDraftExampleBrief, TemplateDraftModel } from "./template-drafts.js";
import {
  previewTemplateDraft,
  readTemplateDraft,
  readTemplateDraftExampleBriefs,
  snapshotTemplateDraft,
  updateTemplateDraftMetadata,
} from "./template-drafts.js";
import type { TemplateScope, TemplateValidationIssue } from "@openwork/document-templates";

export const TEMPLATE_STUDIO_ANCHOR_TITLE = "OpenWork Template Studio";
export const TEMPLATE_STUDIO_SESSION_PREFIX = "OpenWork Template Studio:";
export const TEMPLATE_STUDIO_SYSTEM_MARKER = "Rocket document-template designer";
export const TEMPLATE_STUDIO_TURN_TIMEOUT_MS = 30 * 60 * 1000;
export const TEMPLATE_STUDIO_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 500;
/**
 * OpenCode removes a session from the busy map for a few milliseconds between
 * steps (after `step-finish: tool-calls` and before the next step starts).
 * Requiring several consecutive idle polls avoids ending the turn after the
 * first tool batch, which used to surface an immediate "no changes" message.
 */
const IDLE_CONFIRM_POLLS = 4;
const IDLE_CONFIRM_POLLS_WITH_PENDING_STEP = 12;

export type TemplateStudioEmit = (event: string, data: unknown) => void;

export type TemplateStudioEngine = {
  createSession: (title: string, parentID?: string) => Promise<string>;
  listSessions: () => Promise<unknown[]>;
  prompt: (input: {
    sessionId: string;
    text: string;
    model: TemplateDraftModel | null;
    system?: string;
  }) => Promise<void>;
  status: () => Promise<Record<string, unknown>>;
  messages: (sessionId: string) => Promise<unknown[]>;
  abort: (sessionId: string) => Promise<void>;
};

type ParsedMessage = {
  role: string | null;
  id: string | null;
  completed: boolean;
  text: string;
  reasoning: string;
  tools: Array<{ id: string; name: string; status: string; label: string }>;
  finishReason: string | null;
  error: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseJsonRecord(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Assistant messages carry provider failures in `info.error` after
 * `promptAsync` has already returned. Surface that text instead of letting the
 * turn look like a silent no-op, which hid expired API keys and quota errors
 * behind the "no changes" message.
 */
function readMessageError(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (!isRecord(value)) return null;
  const data = isRecord(value.data) ? value.data : null;
  const responseBody = readString(data?.responseBody) ?? readString(value.responseBody);
  const parsedBody = responseBody ? parseJsonRecord(responseBody) : null;
  const bodyError = isRecord(parsedBody?.error) ? parsedBody.error : null;
  const message = readString(data?.message)
    ?? readString(bodyError?.message)
    ?? readString(value.message)
    ?? readString(value.name);
  if (!message) return null;
  const code = readString(bodyError?.code) ?? readString(data?.code);
  return code && !message.toLowerCase().includes(code.toLowerCase())
    ? `${message} (${code})`
    : message;
}

function toolLabel(tool: string, state: Record<string, unknown> | null): string {
  const input = state && isRecord(state.input) ? state.input : null;
  const path = readString(input?.filePath)
    ?? readString(input?.path)
    ?? readString(input?.file)
    ?? readString(input?.pdf_path);
  const name = path ? basename(path) : "";
  switch (tool) {
    case "read":
      return name ? `Lendo ${name}` : "Lendo arquivo";
    case "write":
    case "edit":
      return name ? `Editando ${name}` : "Editando arquivos";
    case "openwork_pdf_pages":
      return "Renderizando páginas do PDF";
    case "glob":
    case "grep":
      return "Procurando arquivos";
    case "todowrite":
    case "todoread":
      return "Atualizando tarefas";
    default:
      return `Executando ${tool}`;
  }
}

function parseMessage(value: unknown): ParsedMessage | null {
  if (!isRecord(value)) return null;
  const info = isRecord(value.info) ? value.info : value;
  const role = readString(info.role);
  const id = readString(info.id);
  const time = isRecord(info.time) ? info.time : null;
  const completed = typeof time?.completed === "number";
  const parts = Array.isArray(value.parts) ? value.parts : [];
  const texts: string[] = [];
  const reasonings: string[] = [];
  const tools: Array<{ id: string; name: string; status: string; label: string }> = [];
  let finishReason: string | null = null;
  for (const part of parts) {
    if (!isRecord(part)) continue;
    if (part.type === "text" && typeof part.text === "string" && !part.synthetic && !part.ignored) {
      texts.push(part.text);
      continue;
    }
    if (part.type === "reasoning" && typeof part.text === "string") {
      reasonings.push(part.text);
      continue;
    }
    if (part.type === "tool" && typeof part.tool === "string") {
      const state = isRecord(part.state) ? part.state : null;
      tools.push({
        id: readString(part.callID) ?? readString(part.id) ?? `${part.tool}-${tools.length}`,
        name: part.tool,
        status: readString(state?.status) ?? "unknown",
        label: toolLabel(part.tool, state),
      });
    }
    if (part.type === "step-finish") {
      finishReason = readString(part.reason) ?? finishReason;
    }
  }
  return {
    role,
    id,
    completed,
    text: texts.join("\n"),
    reasoning: reasonings.join("\n"),
    tools,
    finishReason,
    error: readMessageError(info.error),
  };
}

function parseMessages(value: unknown[]): ParsedMessage[] {
  return value.flatMap((entry) => {
    const parsed = parseMessage(entry);
    return parsed ? [parsed] : [];
  });
}

function isRunning(statuses: Record<string, unknown>, sessionId: string): boolean {
  const value = statuses[sessionId];
  if (value === undefined || value === null) return false;
  const text = JSON.stringify(value).toLowerCase();
  if (text.includes("idle")) return false;
  return /busy|running|retry|streaming|thinking|responding|compacting/.test(text);
}

function assistantAfter(messages: ParsedMessage[], messageCountBefore: number): ParsedMessage | null {
  return messages.slice(messageCountBefore).filter((message) => message.role === "assistant").at(-1) ?? null;
}

function draftTree(draft: TemplateDraft): string {
  return draft.files
    .map((file) => `- ${file.path} (${file.size} bytes)`)
    .join("\n");
}

function issueLines(issues: TemplateValidationIssue[]): string {
  if (issues.length === 0) return "Nenhum problema conhecido.";
  return issues
    .map((issue) => `- [${issue.severity}] ${issue.code}: ${issue.message}${issue.path ? ` (${issue.path})` : ""}`)
    .join("\n");
}

function supportFilesBlock(input: {
  draft: TemplateDraft;
  examples: TemplateDraftExampleBrief[];
}): string {
  const { draft, examples } = input;
  if (examples.length === 0) return "";
  const budget = 24_000;
  let used = 0;
  const entries: string[] = [];
  examples.forEach((example, index) => {
    const examplePath = join(draft.item.path, example.path);
    const text = example.text.replace(/--- page \d+ ---/g, "").trim();
    const remaining = Math.max(0, budget - used);
    const excerpt = remaining > 0 ? text.slice(0, Math.min(remaining, 12_000)).trim() : "";
    used += excerpt.length;
    const lines = [
      `${index + 1}. ${example.name} (${example.kind}, ${example.mime})`,
      `   Caminho absoluto: ${examplePath}`,
      example.note ? `   Observação: ${example.note}` : "",
      example.kind === "pdf"
        ? `   Para inspecionar, use openwork_pdf_pages com pdf_path exatamente "${examplePath}" e no máximo 4 páginas por chamada (por exemplo [1,2,3,4] e depois [5,6,7,8]). Não use read no PDF.`
        : "",
      excerpt ? "   Trecho extraído:" : "",
      excerpt ? excerpt : "",
    ].filter(Boolean);
    entries.push(lines.join("\n"));
  });
  return ["", "## Arquivos de apoio", entries.join("\n\n")].join("\n");
}

function buildPrompt(input: {
  draft: TemplateDraft;
  message: string;
  examples: TemplateDraftExampleBrief[];
}): string {
  const { draft, message, examples } = input;
  const manifest = draft.manifest;
  const base = draft.draft.base
    ? `Este rascunho é baseado em "${draft.draft.base.slug}" na revisão ${draft.draft.base.revision}.`
    : "Este é um modelo novo.";
  const supportBlock = supportFilesBlock({ draft, examples });
  return [
    `Diretório do rascunho: ${draft.item.path}`,
    base,
    "",
    "## Estado atual",
    manifest
      ? `Modelo: ${manifest.name} (${manifest.kind})\n${manifest.description}`
      : "O manifesto atual é inválido.",
    "",
    "Arquivos:",
    draftTree(draft),
    "",
    "Validação:",
    issueLines(draft.issues),
    supportBlock,
    "",
    "## Pedido do usuário",
    message.trim(),
    "",
    "Trabalhe apenas dentro do diretório do rascunho. Use read/write/edit/glob/grep e openwork_pdf_pages para PDFs. Não use bash, rede, MCPs ou subagentes. Analise referências em lotes pequenos, comece a editar cedo e não tente planejar o documento inteiro antes de escrever. Tipos de slot válidos: text, markdown, html, number, date, image, table, list, object, boolean. Use html para blocos HTML prontos com {{{placeholder}}}. Ao terminar, garanta que o manifesto valide e que a pré-visualização renderize.",
  ].join("\n");
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function sessionRecord(value: unknown): { id: string; title: string; parentID: string | null } | null {
  if (!isRecord(value)) return null;
  const id = readString(value.id);
  if (!id) return null;
  return {
    id,
    title: readString(value.title) ?? "",
    parentID: readString(value.parentID),
  };
}

/**
 * Child sessions are hidden by the app, but OpenCode rejects a parentID that
 * does not exist. Reuse any existing root session as the anchor; when the
 * workspace has no sessions, create one stable, never-prompted anchor that the
 * app hides by title.
 */
async function ensureStudioParent(engine: TemplateStudioEngine): Promise<string> {
  const sessions = (await engine.listSessions().catch(() => []))
    .flatMap((entry) => {
      const parsed = sessionRecord(entry);
      return parsed ? [parsed] : [];
    });
  const anchor = sessions.find((session) => !session.parentID && session.title === TEMPLATE_STUDIO_ANCHOR_TITLE);
  if (anchor) return anchor.id;
  const root = sessions.find((session) => !session.parentID);
  if (root) return root.id;
  return await engine.createSession(TEMPLATE_STUDIO_ANCHOR_TITLE);
}

export async function runTemplateStudioTurn(input: {
  workspaceRoot: string;
  scope: TemplateScope;
  draftId: string;
  message: string;
  model: TemplateDraftModel | null;
  highlightSlots?: boolean;
  engine: TemplateStudioEngine;
  emit: TemplateStudioEmit;
  signal: AbortSignal;
}): Promise<void> {
  const draft = await readTemplateDraft(input.scope, input.workspaceRoot, input.draftId);
  const scope = input.scope;

  let sessionId = draft.draft.sessionId;
  if (!sessionId) {
    const parentId = await ensureStudioParent(input.engine);
    sessionId = await input.engine.createSession(`${TEMPLATE_STUDIO_SESSION_PREFIX} ${draft.draft.title}`, parentId);
    await updateTemplateDraftMetadata(scope, input.workspaceRoot, input.draftId, { sessionId });
  }

  await snapshotTemplateDraft(scope, input.workspaceRoot, input.draftId);
  await updateTemplateDraftMetadata(scope, input.workspaceRoot, input.draftId, {
    model: input.model,
  });
  input.emit("turn.started", { sessionId, draftId: input.draftId });

  const examples = await readTemplateDraftExampleBriefs(scope, input.workspaceRoot, input.draftId).catch(() => []);
  const prompt = buildPrompt({ draft, message: input.message, examples });
  const beforeMessages = await input.engine.messages(sessionId).catch(() => []);
  const beforeParsed = parseMessages(beforeMessages);
  const messageCountBefore = beforeParsed.length;
  let lastText = "";
  let lastReasoning = "";
  let lastToolSignature = "";
  let lastFinishReason: string | null = null;
  let lastAssistantError: string | null = null;
  let lastAssistantId: string | null = null;
  let observedAssistant = false;
  let anyText = "";
  let lastProgressAt = Date.now();
  let idlePolls = 0;
  let lastMessageSignature = "";
  const deadline = Date.now() + TEMPLATE_STUDIO_TURN_TIMEOUT_MS;

  try {
    await input.engine.prompt({
      sessionId,
      text: prompt,
      model: input.model,
      system: TEMPLATE_STUDIO_SYSTEM_MARKER,
    });
  } catch (error) {
    input.emit("turn.error", {
      message: error instanceof Error ? error.message : "The model could not start the turn.",
      retryable: true,
    });
    return;
  }

  while (!input.signal.aborted && Date.now() < deadline) {
    const [statusResult, messagesResult] = await Promise.allSettled([
      input.engine.status(),
      input.engine.messages(sessionId),
    ]);
    const statuses = statusResult.status === "fulfilled" ? statusResult.value : null;
    const rawMessages = messagesResult.status === "fulfilled" ? messagesResult.value : null;
    const messages = parseMessages(rawMessages ?? []);
    const assistant = assistantAfter(messages, messageCountBefore);
    if (assistant) {
      observedAssistant = true;
      lastFinishReason = assistant.finishReason ?? lastFinishReason;
      lastAssistantError = assistant.error;
      if (assistant.id !== lastAssistantId) {
        lastAssistantId = assistant.id;
        lastText = "";
        lastReasoning = "";
        input.emit("text.delta", { delta: "", reset: true });
      }
      if (assistant.reasoning && assistant.reasoning !== lastReasoning) {
        lastReasoning = assistant.reasoning;
        lastProgressAt = Date.now();
        input.emit("activity", {
          id: "reasoning",
          label: "Analisando o modelo e a referência",
          status: "running",
        });
      }
      if (assistant.text && assistant.text !== lastText) {
        const reset = !assistant.text.startsWith(lastText);
        const delta = reset ? assistant.text : assistant.text.slice(lastText.length);
        lastText = assistant.text;
        anyText = assistant.text;
        lastProgressAt = Date.now();
        if (delta) input.emit("text.delta", { delta, reset });
      }
      const toolSignature = JSON.stringify(assistant.tools);
      if (toolSignature !== lastToolSignature) {
        lastToolSignature = toolSignature;
        lastProgressAt = Date.now();
        input.emit("tools", { tools: assistant.tools });
        for (const tool of assistant.tools) input.emit("activity", tool);
      }
    }

    const running = statuses ? isRunning(statuses, sessionId) : true;
    const lastMessage = messages[messages.length - 1] ?? null;
    const signature = [
      messages.length,
      lastMessage?.id ?? "",
      String(lastMessage?.completed ?? false),
      lastText.length,
      String(lastFinishReason ?? ""),
      String(lastToolSignature.length),
    ].join(":");
    const stable = signature === lastMessageSignature;
    lastMessageSignature = signature;
    const stepPending = Boolean(assistant && (!assistant.completed || assistant.finishReason === "tool-calls"));
    if (statuses && rawMessages && !running && observedAssistant && stable) {
      idlePolls += 1;
      const required = stepPending ? IDLE_CONFIRM_POLLS_WITH_PENDING_STEP : IDLE_CONFIRM_POLLS;
      if (idlePolls >= required) break;
    } else {
      idlePolls = 0;
    }

    if (Date.now() - lastProgressAt > TEMPLATE_STUDIO_IDLE_TIMEOUT_MS) {
      await input.engine.abort(sessionId).catch(() => undefined);
      input.emit("turn.error", {
        message: "O modelo ficou sem progresso por 5 minutos e o turno foi interrompido.",
        retryable: true,
      });
      return;
    }
    try {
      await sleep(POLL_INTERVAL_MS, input.signal);
    } catch {
      break;
    }
  }

  if (input.signal.aborted) {
    await input.engine.abort(sessionId).catch(() => undefined);
  } else if (Date.now() >= deadline) {
    await input.engine.abort(sessionId).catch(() => undefined);
    input.emit("turn.error", {
      message: "O turno excedeu 30 minutos e foi interrompido.",
      retryable: true,
    });
    return;
  }

  const updated = await readTemplateDraft(scope, input.workspaceRoot, input.draftId);
  const changed = updated.item.revision !== draft.item.revision;
  if (changed) input.emit("files.changed", { revision: updated.item.revision, files: updated.files.map((file) => file.path) });
  input.emit("validation", { issues: updated.issues, revision: updated.item.revision });

  try {
    const preview = await previewTemplateDraft({
      scope,
      workspaceRoot: input.workspaceRoot,
      id: input.draftId,
      highlightSlots: input.highlightSlots === true,
    });
    input.emit("preview.updated", preview);
  } catch (error) {
    input.emit("preview.error", {
      message: error instanceof Error ? error.message : "The preview could not be rendered.",
    });
  }

  const hasChanges = changed;
  const hasVisibleText = Boolean(anyText.trim());
  const outputLimited = lastFinishReason === "length" && !hasChanges;
  if (lastAssistantError && !input.signal.aborted) {
    input.emit("turn.error", { message: lastAssistantError, retryable: true });
    return;
  }
  const scannedReference = examples.some((entry) => entry.kind === "pdf" && !entry.text);
  const emptyTurnMessage = scannedReference
    ? "A IA terminou sem produzir alterações nesta tentativa. Tente novamente ou use um modelo com visão para referências digitalizadas."
    : "A IA terminou sem produzir alterações nesta tentativa. Verifique o modelo escolhido e tente novamente.";
  const message = outputLimited
    ? "O modelo atingiu o limite de saída antes de concluir. Tente novamente, reduza o pedido, diminua o esforço de raciocínio ou escolha um modelo com mais capacidade."
    : !hasChanges && !hasVisibleText
      ? emptyTurnMessage
      : hasChanges && !hasVisibleText
        ? "Alterações aplicadas. Veja a pré-visualização."
        : undefined;
  input.emit("turn.finished", {
    ok: !outputLimited && !updated.issues.some((issue) => issue.severity === "error"),
    revision: updated.item.revision,
    sessionId,
    issues: updated.issues,
    ...(message ? { message } : {}),
  });
}
