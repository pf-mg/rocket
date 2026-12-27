/**
 * OpenCode-backed planner and task executor for autonomous executions.
 *
 * A planning turn produces a JSON plan. Each task then runs in its own engine
 * session with a per-session autonomy policy. The policy is the only part that
 * influences permission prompts: the engine still owns `allow`/`ask`/`deny`.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import {
  artifactTypeFromPath,
  defaultAutonomyPolicy,
  removeAutonomySessionPolicy,
  resolvePolicyPath,
  writeAutonomySessionPolicy,
  type AutonomyPolicy,
} from "./autonomy-policy.js";
import type { ArtifactExpectation } from "./artifact-validation.js";
import { discoverArtifacts } from "./execution-orchestrator.js";
import { listSkills } from "./skills.js";
import { listSkillMemories } from "./skills-memory.js";
import {
  AutonomyTaskBlockedError,
  type ExecutionPlanner,
  type ExecutionRecord,
  type ExecutionRunnerContext,
  type ExecutionSkillRecord,
  type ExecutionTaskExecutor,
  type ExecutionTaskRecord,
  type PlannedTask,
  type TaskExecutionResult,
} from "./execution-types.js";

export type AutonomyPromptFile = { url: string; mime: string; filename: string };

export type AutonomySessionRule = { permission: string; pattern: string; action: "allow" | "deny" | "ask" };

export interface AutonomyEngine {
  createSession(title: string, parentID?: string, permission?: AutonomySessionRule[]): Promise<string>;
  prompt(input: {
    sessionId: string;
    text: string;
    files?: AutonomyPromptFile[];
    agent?: string;
    system?: string;
    model?: { providerID: string; modelID: string; variant?: string | null } | null;
  }): Promise<void>;
  /** With a session id, asks the engine generation that owns the session. */
  status(sessionId?: string): Promise<Record<string, unknown>>;
  messages(sessionId: string): Promise<unknown[]>;
  abort(sessionId: string): Promise<void>;
}

type ParsedMessage = {
  role: string | null;
  id: string | null;
  completed: boolean;
  text: string;
  finishReason: string | null;
  error: string | null;
  errorDetail: AutonomyTurnErrorDetail | null;
  tools: number;
};

/** Structured engine error, used to tell an unavailable model from other failures. */
export type AutonomyTurnErrorDetail = {
  name: string | null;
  statusCode: number | null;
  message: string;
  body: string | null;
};

export type AutonomyTurnResult = {
  sessionId: string;
  text: string;
  finishReason: string | null;
  error: string | null;
  errorDetail: AutonomyTurnErrorDetail | null;
  aborted: boolean;
  timedOut: boolean;
};

export type AutonomyTurnOptions = {
  sessionId: string;
  text: string;
  files?: AutonomyPromptFile[];
  agent?: string;
  system?: string;
  model?: { providerID: string; modelID: string; variant?: string | null } | null;
  signal: AbortSignal;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  pollIntervalMs?: number;
  /** Give up when the engine keeps retrying the provider for this long. */
  retryTimeoutMs?: number;
  /** Give up when the engine never starts answering. */
  startTimeoutMs?: number;
  /** Idle polls that confirm the end of the turn. */
  settledPolls?: number;
  /** Called once per spell of provider retries, with the provider message. */
  onProviderRetry?: (message: string) => void;
  /** Called on every poll. Returning `true` means the turn waits for a person. */
  onPoll?: () => Promise<boolean>;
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

function readErrorDetail(value: unknown): AutonomyTurnErrorDetail | null {
  const message = readMessageError(value);
  if (!message) return null;
  const record = isRecord(value) ? value : null;
  const data = isRecord(record?.data) ? record.data : null;
  const statusCode = data?.statusCode ?? data?.status ?? record?.statusCode;
  return {
    name: readString(record?.name),
    statusCode: typeof statusCode === "number" ? statusCode : null,
    message,
    body: (readString(data?.responseBody) ?? readString(record?.responseBody))?.slice(0, 4_000) ?? null,
  };
}

/** Message of an ongoing provider retry, or null when the engine is not retrying. */
function retryMessage(statuses: Record<string, unknown> | null, sessionId: string): string | null {
  const value = statuses?.[sessionId];
  if (!isRecord(value) || value.type !== "retry") return null;
  return readString(value.message)?.trim() || "O provedor do modelo não respondeu.";
}

function parseMessages(value: unknown[]): ParsedMessage[] {
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const info = isRecord(entry.info) ? entry.info : entry;
    const role = readString(info.role);
    const id = readString(info.id);
    const time = isRecord(info.time) ? info.time : null;
    const completed = typeof time?.completed === "number";
    const parts = Array.isArray(entry.parts) ? entry.parts : [];
    const texts: string[] = [];
    let finishReason: string | null = null;
    let tools = 0;
    for (const part of parts) {
      if (!isRecord(part)) continue;
      if (part.type === "text" && typeof part.text === "string" && !part.synthetic && !part.ignored) {
        texts.push(part.text);
      }
      if (part.type === "tool") tools += 1;
      if (part.type === "step-finish") finishReason = readString(part.reason) ?? finishReason;
    }
    return [{
      role,
      id,
      completed,
      text: texts.join("\n"),
      finishReason,
      error: readMessageError(info.error),
      errorDetail: readErrorDetail(info.error),
      tools,
    }];
  });
}

function isRunningStatus(statuses: Record<string, unknown>, sessionId: string): boolean | null {
  const value = statuses[sessionId];
  if (value === undefined || value === null) return null;
  const text = JSON.stringify(value).toLowerCase();
  if (text.includes("idle")) return false;
  if (text.includes("retry") || text.includes("busy") || text.includes("running")) return true;
  return null;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolvePromise();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Runs one prompt turn and waits until the engine has been idle long enough. */
export async function runAutonomyTurn(
  engine: AutonomyEngine,
  options: AutonomyTurnOptions,
): Promise<AutonomyTurnResult> {
  const timeoutMs = options.timeoutMs ?? 30 * 60 * 1000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 10 * 60 * 1000;
  const pollIntervalMs = options.pollIntervalMs ?? 750;
  let deadline = Date.now() + timeoutMs;
  let lastPollAt = Date.now();
  const before = parseMessages(await engine.messages(options.sessionId).catch(() => []));
  let lastProgressAt = Date.now();
  let lastSignature = "";
  let idlePolls = 0;
  let assistant: ParsedMessage | null = null;
  let text = "";
  let aborted = false;
  let timedOut = false;
  let givenUp: AutonomyTurnErrorDetail | null = null;
  let retryingSince: number | null = null;
  const startedAt = Date.now();

  try {
    await engine.prompt({
      sessionId: options.sessionId,
      text: options.text,
      ...(options.files?.length ? { files: options.files } : {}),
      ...(options.agent ? { agent: options.agent } : {}),
      ...(options.system ? { system: options.system } : {}),
      ...(options.model ? { model: options.model } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      sessionId: options.sessionId,
      text: "",
      finishReason: null,
      error: message,
      errorDetail: { name: "EnginePromptError", statusCode: null, message, body: null },
      aborted: false,
      timedOut: false,
    };
  }

  while (Date.now() < deadline) {
    // A long gap between polls means the computer slept. Sleeping time is not
    // time the model spent stuck.
    const gap = Date.now() - lastPollAt;
    if (gap > pollIntervalMs + 60_000) {
      deadline += gap;
      lastProgressAt += gap;
      if (retryingSince !== null) retryingSince += gap;
    }
    lastPollAt = Date.now();
    if (options.signal.aborted) {
      aborted = true;
      await engine.abort(options.sessionId).catch(() => undefined);
      break;
    }
    const [statusResult, messagesResult] = await Promise.allSettled([
      engine.status(options.sessionId),
      engine.messages(options.sessionId),
    ]);
    const statuses = statusResult.status === "fulfilled" ? statusResult.value : null;
    const rawMessages = messagesResult.status === "fulfilled" ? messagesResult.value : null;
    const messages = parseMessages(rawMessages ?? []);
    const after = messages.slice(before.length).filter((message) => message.role === "assistant");
    const current = after.at(-1) ?? null;
    if (current) {
      assistant = current;
      if (current.text) text = current.text;
    }
    const signature = [
      messages.length,
      current?.id ?? "",
      current?.completed ?? false,
      current?.text.length ?? 0,
      current?.tools ?? 0,
      current?.finishReason ?? "",
    ].join(":");
    if (signature !== lastSignature) {
      lastSignature = signature;
      lastProgressAt = Date.now();
      idlePolls = 0;
    }
    const running = statuses ? isRunningStatus(statuses, options.sessionId) : null;
    const stable = current !== null && signature === lastSignature;
    // Without a status entry only a finished message proves the turn is over.
    const settled = running === false || (running === null && Boolean(current?.completed || current?.error));
    if (rawMessages && current && stable && settled) {
      idlePolls += 1;
      if (idlePolls >= (options.settledPolls ?? 5)) break;
    }
    const retrying = retryMessage(statuses, options.sessionId);
    if (!retrying) {
      retryingSince = null;
    } else {
      if (retryingSince === null) options.onProviderRetry?.(retrying);
      retryingSince ??= Date.now();
      if (options.retryTimeoutMs !== undefined && Date.now() - retryingSince >= options.retryTimeoutMs) {
        givenUp = { name: "ProviderRetryTimeout", statusCode: null, message: retrying, body: null };
        await engine.abort(options.sessionId).catch(() => undefined);
        break;
      }
    }
    if (
      options.startTimeoutMs !== undefined
      && !current
      && running !== true
      && Date.now() - startedAt >= options.startTimeoutMs
    ) {
      givenUp = { name: "EngineNotStarted", statusCode: null, message: "O motor não iniciou a resposta.", body: null };
      await engine.abort(options.sessionId).catch(() => undefined);
      break;
    }
    if (options.onPoll && await options.onPoll().catch(() => false)) {
      lastProgressAt = Date.now();
      idlePolls = 0;
    }
    if (Date.now() - lastProgressAt > idleTimeoutMs) {
      timedOut = true;
      await engine.abort(options.sessionId).catch(() => undefined);
      break;
    }
    try {
      await sleep(pollIntervalMs, options.signal);
    } catch {
      aborted = options.signal.aborted;
      break;
    }
  }
  if (!givenUp && !aborted && Date.now() >= deadline) {
    timedOut = true;
    await engine.abort(options.sessionId).catch(() => undefined);
  }

  const error = givenUp?.message ?? assistant?.error ?? (timedOut ? "O turno excedeu o tempo limite." : null);
  return {
    sessionId: options.sessionId,
    text: assistant?.text ?? text,
    finishReason: assistant?.finishReason ?? null,
    error,
    errorDetail: givenUp ?? assistant?.errorDetail ?? null,
    aborted,
    timedOut,
  };
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed.slice(trimmed.indexOf("{"), trimmed.lastIndexOf("}") + 1);
  try {
    return JSON.parse(candidate);
  } catch {
    // Fall through to a brace-balanced scan.
  }
  for (let start = trimmed.indexOf("{"); start >= 0; start = trimmed.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < trimmed.length; index += 1) {
      const char = trimmed[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === "\"") inString = false;
        continue;
      }
      if (char === "\"") {
        inString = true;
        continue;
      }
      if (char === "{") depth += 1;
      if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(trimmed.slice(start, index + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

function fallbackPlan(execution: ExecutionRecord): PlannedTask[] {
  const expectedArtifacts: ArtifactExpectation[] = [];
  if (execution.destination) {
    expectedArtifacts.push({
      directory: execution.destination,
      ...(execution.artifactTypes.length === 1 ? { type: execution.artifactTypes[0] } : {}),
    });
  }
  return [{
    id: "task-1",
    title: "Executar a solicitação",
    prompt: execution.prompt,
    dependsOn: [],
    expectedArtifacts,
  }];
}

function planFromUnknown(value: unknown): PlannedTask[] | null {
  const record = isRecord(value) ? value : null;
  const tasks = Array.isArray(record?.tasks) ? record.tasks : Array.isArray(value) ? value : null;
  if (!tasks) return null;
  const result: PlannedTask[] = [];
  for (const entry of tasks) {
    if (!isRecord(entry)) return null;
    const prompt = readString(entry.prompt)?.trim();
    if (!prompt) return null;
    const dependsOn = Array.isArray(entry.dependsOn)
      ? entry.dependsOn.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []))
      : [];
    const expectedArtifacts = Array.isArray(entry.expectedArtifacts)
      ? entry.expectedArtifacts.flatMap((item) => (isRecord(item) ? [item as unknown as ArtifactExpectation] : []))
      : [];
    result.push({
      id: readString(entry.id)?.trim() || undefined,
      title: readString(entry.title)?.trim() || "Tarefa",
      prompt,
      dependsOn,
      expectedArtifacts,
    });
  }
  return result.length ? result : null;
}

async function skillRecords(workspaceRoot: string, execution: ExecutionRecord): Promise<{
  records: ExecutionSkillRecord[];
  catalog: Array<{ name: string; description: string; trigger?: string; memory?: string }>;
}> {
  const skills = await listSkills(workspaceRoot, false).catch(() => []);
  const memories = await listSkillMemories(workspaceRoot).catch(() => []);
  const memoryByName = new Map(memories.map((memory) => [memory.skill, memory]));
  const records: ExecutionSkillRecord[] = [];
  for (const skill of skills) {
    let version: string | undefined;
    try {
      const bytes = await readFile(skill.path);
      version = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    } catch {
      version = undefined;
    }
    records.push({ name: skill.name, path: skill.path, ...(version ? { version } : {}) });
  }
  execution.skills = records;
  return {
    records,
    catalog: skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      ...(skill.trigger ? { trigger: skill.trigger } : {}),
      ...(memoryByName.has(skill.name)
        ? { memory: `memória com ${memoryByName.get(skill.name)!.procedureCount} procedimento(s)` }
        : {}),
    })),
  };
}

export interface OpenCodeExecutionPlannerOptions {
  engine: AutonomyEngine;
  workspaceRoot: string;
  maxTasks?: number;
  turnTimeoutMs?: number;
  idleTimeoutMs?: number;
  pollIntervalMs?: number;
}

export class OpenCodeExecutionPlanner implements ExecutionPlanner {
  constructor(private readonly options: OpenCodeExecutionPlannerOptions) {}

  async plan(context: ExecutionRunnerContext): Promise<PlannedTask[]> {
    const { execution, signal, journal } = context;
    const { catalog } = await skillRecords(this.options.workspaceRoot, execution);
    const sessionId = await this.options.engine.createSession(`Rocket Autonomia · plano · ${execution.name}`);
    const policy = defaultAutonomyPolicy("fully", this.options.workspaceRoot, {
      operations: ["read"],
      allowedDirectories: [this.options.workspaceRoot],
      artifactTypes: [],
      onUnauthorized: "block",
      allowQuestions: false,
      maxAttempts: 1,
      maxConcurrency: 1,
      executionId: execution.id,
      taskId: "planning",
    });
    await writeAutonomySessionPolicy(this.options.workspaceRoot, sessionId, policy, { global: true });
    try {
      const system = [
        "Você é o planejador de execuções autônomas do Rocket.",
        "Responda SOMENTE com um objeto JSON válido. Não use ferramentas. Não crie arquivos.",
        "O JSON deve ter a forma:",
        '{"tasks":[{"id":"task-1","title":"...","prompt":"instruções autocontidas","dependsOn":[],"expectedArtifacts":[{"path":"/caminho/absoluto/arquivo.pdf","type":"pdf","requiredText":["texto esperado"]}]}]}',
        "Cada tarefa deve ser uma unidade executável independente ou declarar suas dependências.",
        "Prefira tarefas independentes; use dependsOn apenas quando uma tarefa realmente precisar do resultado de outra.",
        "Não invente autorizações. Use apenas os diretórios e tipos de artefato informados.",
        "Inclua em cada prompt o skill e o caminho do artefato esperado, quando aplicável.",
        "Se a solicitação for simples, devolva uma única tarefa.",
      ].join("\n");
      const prompt = [
        `Solicitação original:\n${execution.prompt}`,
        "",
        `Modo de autonomia: ${execution.mode}`,
        `Diretório de destino: ${execution.destination ?? "(não informado)"}`,
        `Diretórios autorizados: ${execution.allowedDirectories.join(", ")}`,
        `Tipos de artefato autorizados: ${execution.artifactTypes.join(", ") || "(nenhum)"}`,
        `Limite de tarefas: ${this.options.maxTasks ?? 60}`,
        "",
        "Skills disponíveis:",
        catalog.length
          ? catalog.map((skill) => `- ${skill.name}: ${skill.description}${skill.memory ? ` (${skill.memory})` : ""}`).join("\n")
          : "(nenhuma skill carregada)",
        "",
        "Decomponha a solicitação. Não execute as tarefas agora.",
      ].join("\n");
      const turn = await runAutonomyTurn(this.options.engine, {
        sessionId,
        text: prompt,
        system,
        model: execution.model,
        signal,
        timeoutMs: this.options.turnTimeoutMs ?? 5 * 60 * 1000,
        idleTimeoutMs: this.options.idleTimeoutMs ?? 2 * 60 * 1000,
        pollIntervalMs: this.options.pollIntervalMs,
      });
      if (turn.aborted) throw new Error("Planejamento cancelado.");
      const parsed = planFromUnknown(extractJsonObject(turn.text));
      if (parsed) return parsed;
      await journal.append("planning.fallback", {
        reason: turn.error ?? "A resposta do planejador não continha JSON válido.",
      });
      execution.warnings.push("O planejador não retornou um plano válido; a execução usará uma tarefa única.");
      return fallbackPlan(execution);
    } finally {
      await removeAutonomySessionPolicy(this.options.workspaceRoot, sessionId);
    }
  }
}

export interface OpenCodeTaskExecutorOptions {
  engine: AutonomyEngine;
  workspaceRoot: string;
  turnTimeoutMs?: number;
  idleTimeoutMs?: number;
  pollIntervalMs?: number;
}

export class OpenCodeTaskExecutor implements ExecutionTaskExecutor {
  constructor(private readonly options: OpenCodeTaskExecutorOptions) {}

  async execute(
    context: ExecutionRunnerContext & { task: ExecutionTaskRecord },
  ): Promise<TaskExecutionResult> {
    const { execution, task, signal, journal } = context;
    const sessionId = await this.options.engine.createSession(`Rocket Autonomia · ${execution.name} · ${task.title}`);
    const policy = this.policyFor(execution, task);
    await writeAutonomySessionPolicy(this.options.workspaceRoot, sessionId, policy, { global: true });
    try {
      const prompt = this.taskPrompt(execution, task);
      const turn = await runAutonomyTurn(this.options.engine, {
        sessionId,
        text: prompt,
        model: execution.model,
        signal,
        timeoutMs: this.options.turnTimeoutMs,
        idleTimeoutMs: this.options.idleTimeoutMs,
        pollIntervalMs: this.options.pollIntervalMs,
      });
      if (turn.aborted) throw new Error("Tarefa cancelada.");
      if (turn.error) throw new Error(turn.error);
      if (turn.timedOut) throw new Error("A tarefa excedeu o tempo limite.");
      if (/\b(?:permission|not authorized|unauthorized|denied|negad[oa]|não autorizad[oa])\b/i.test(turn.text) && !turn.text.match(/conclu[íi]/i)) {
        throw new AutonomyTaskBlockedError("A tarefa encontrou uma operação não autorizada.");
      }
      const artifacts = await this.collectArtifacts(execution, task);
      const warnings = turn.finishReason === "length" ? ["O modelo atingiu o limite de saída antes de terminar."] : [];
      await journal.append("task.turn", {
        sessionId,
        finishReason: turn.finishReason,
        textLength: turn.text.length,
        artifacts: artifacts.map((artifact) => artifact.path),
      }, task.id);
      return {
        sessionId,
        artifacts,
        warnings,
        output: turn.text,
        retryable: artifacts.length === 0 || task.expectedArtifacts.length > 0,
      };
    } finally {
      await removeAutonomySessionPolicy(this.options.workspaceRoot, sessionId);
    }
  }

  private policyFor(execution: ExecutionRecord, task: ExecutionTaskRecord): AutonomyPolicy {
    return defaultAutonomyPolicy(execution.mode, this.options.workspaceRoot, {
      operations: execution.operations,
      allowedDirectories: execution.allowedDirectories,
      artifactTypes: execution.artifactTypes,
      onUnauthorized: execution.onUnauthorized,
      allowQuestions: execution.allowQuestions,
      allowedCommands: execution.allowedCommands,
      ...(execution.packs ? { packs: execution.packs } : {}),
      maxAttempts: execution.maxAttempts,
      maxConcurrency: execution.maxConcurrency,
      executionId: execution.id,
      taskId: task.id,
    });
  }

  private taskPrompt(execution: ExecutionRecord, task: ExecutionTaskRecord): string {
    const expected = task.expectedArtifacts.length
      ? task.expectedArtifacts.map((expectation) => {
          const target = expectation.path ?? expectation.directory ?? "(não informado)";
          return `- ${expectation.type ?? "artefato"}: ${target}${expectation.requiredText?.length ? ` · conteúdo esperado: ${expectation.requiredText.join(", ")}` : ""}`;
        }).join("\n")
      : "- Nenhum artefato específico; registre os caminhos criados.";
    return [
      `Você está executando a tarefa "${task.title}" da execução autônoma "${execution.name}".`,
      "",
      `Solicitação original da pessoa:\n${execution.prompt}`,
      "",
      `Instruções desta tarefa:\n${task.prompt}`,
      "",
      `Diretório de destino: ${execution.destination ?? "(não informado)"}`,
      `Diretórios autorizados para escrita: ${execution.allowedDirectories.join(", ")}`,
      `Tipos de artefato autorizados: ${execution.artifactTypes.join(", ") || "(nenhum)"}`,
      "Artefatos esperados:",
      expected,
      "",
      "Regras:",
      "- Conclua a tarefa integralmente e crie os artefatos solicitados.",
      "- Operações previamente autorizadas não precisam de confirmação; não peça aprovação.",
      "- Se uma operação for negada, NÃO tente contornar a permissão. Registre o bloqueio e encerre esta tarefa.",
      "- Não grave fora dos diretórios autorizados.",
      "- Ao terminar, informe de forma objetiva o que foi feito e os caminhos dos arquivos criados.",
    ].join("\n");
  }

  private async collectArtifacts(
    execution: ExecutionRecord,
    task: ExecutionTaskRecord,
  ): Promise<Array<{ path: string; expectation?: ArtifactExpectation }>> {
    const found = new Map<string, ArtifactExpectation | undefined>();
    const since = task.startedAt ?? execution.startedAt ?? Date.now();
    for (const expectation of task.expectedArtifacts) {
      if (expectation.path) {
        const path = resolvePolicyPath(this.options.workspaceRoot, expectation.path);
        found.set(path, expectation);
        continue;
      }
      if (expectation.directory) {
        const directory = resolvePolicyPath(this.options.workspaceRoot, expectation.directory);
        const files = await discoverArtifacts(directory, since, expectation.type ? [expectation.type] : execution.artifactTypes);
        for (const path of files) found.set(path, { ...expectation, path });
      }
    }
    if (task.expectedArtifacts.length === 0 && execution.destination) {
      const files = await discoverArtifacts(
        execution.destination,
        since,
        execution.artifactTypes.length ? execution.artifactTypes : ["any"],
      );
      for (const path of files) found.set(path, undefined);
    }
    if (found.size === 0) {
      const roots = [execution.destination, this.options.workspaceRoot].filter((value): value is string => Boolean(value));
      for (const root of roots) {
        const files = await discoverArtifacts(root, since, execution.artifactTypes.length ? execution.artifactTypes : ["any"], 20);
        for (const path of files) found.set(path, undefined);
      }
    }
    return [...found.entries()].slice(0, 120).map(([path, expectation]) => {
      const matched = expectation
        ?? task.expectedArtifacts.find((candidate) => candidate.path && resolvePolicyPath(this.options.workspaceRoot, candidate.path) === path)
        ?? task.expectedArtifacts.find((candidate) => candidate.type && candidate.type !== "any" && candidate.type === artifactTypeFromPath(path));
      return { path, ...(matched ? { expectation: matched } : {}) };
    });
  }
}
