import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import type { ScheduledTaskBatchInput, ScheduledTaskInput, ScheduledTaskModel, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { evaluateAutonomyPermission, forbiddenToolTarget, readAutonomyConfig, readAutonomySessionPolicy, refusedToolCall, writeAutonomyConfig } from "../autonomy-policy.js";
import type { AutonomyPromptFile, AutonomySessionRule } from "../execution-runner.js";
import { OpenWorkAutonomy } from "../opencode-plugins/openwork-autonomy.js";
import { mkdtempOutsideOsTemp } from "../test-workspace-root.js";
import type { WorkspaceInfo } from "../types.js";
import { batchPrompt, csvCell, itemFolderNames, moveWithoutOverwrite, scanBatchFiles } from "./batch-files.js";
import type { EnginePermission, EngineProvider, EngineQuestion, ScheduledTaskEngine } from "./executor.js";
import { ScheduledTaskScheduler, type ScheduledTaskEvent, type ScheduledTaskSchedulerOptions } from "./scheduler.js";
import { ExecutionSlots, isOverloadMessage, ProviderCongestion, SLOT_PRIORITY } from "./slots.js";
import { ScheduledTaskStore } from "./store.js";

const TIMEZONE = "America/Sao_Paulo";
const LOCAL: ScheduledTaskModel = { providerID: "ollama", modelID: "qwen3" };
const NETWORK: ScheduledTaskModel = { providerID: "pleiades", modelID: "chat" };
const EXTERNAL: ScheduledTaskModel = { providerID: "openai", modelID: "gpt" };
const DOWN = { error: { name: "APIError", data: { message: "connect ECONNREFUSED", statusCode: 503 } } };

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

type Prompt = { sessionId: string; text: string; model: ScheduledTaskModel; file: string; files: AutonomyPromptFile[] };
/** `stopped`: the turn ended on a refused tool call, as the engine does. */
type Reply = string | { error: Record<string, unknown> } | { stopped: string } | Promise<string>;

class FakeEngine implements ScheduledTaskEngine {
  readonly prompts: Prompt[] = [];
  readonly created: Array<{ id: string; title: string; parentID?: string; rules?: AutonomySessionRule[] }> = [];
  catalog: EngineProvider[] = [
    { id: "ollama", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", models: ["qwen3"], connected: true },
    { id: "pleiades", name: "Pleiades", baseUrl: null, models: ["chat"], connected: true },
    { id: "openai", name: "OpenAI", baseUrl: null, models: ["gpt"], connected: true },
  ];
  permissions: EnginePermission[] = [];
  readonly replies = new Map<string, (answer: { reply: string; message?: string }) => void>();
  /** Asks like the real engine and waits for the answer. */
  ask(sessionID: string, permission: string, patterns: string[], metadata: Record<string, unknown> = {}) {
    const id = `per_${sessionID}_${this.asked += 1}`;
    this.permissions = [...this.permissions, { id, sessionID, permission, patterns, metadata }];
    return new Promise<{ reply: string; message?: string }>((resolve) => this.replies.set(id, resolve));
  }
  private asked = 0;
  busy: Array<{ id: string; providerID: string | null }> = [];
  running = 0;
  peak = 0;
  reply: (prompt: Prompt) => Reply | Promise<Reply> = (prompt) => `Resposta de ${prompt.file}`;
  private readonly history = new Map<string, unknown[]>();
  private readonly active = new Set<string>();

  async createSession(title: string, parentID?: string, rules?: AutonomySessionRule[]) {
    const id = `ses_item_${this.created.length + 1}`;
    this.created.push({ id, title, ...(parentID ? { parentID } : {}), ...(rules ? { rules } : {}) });
    return id;
  }
  async prompt(input: { sessionId: string; text: string; files?: AutonomyPromptFile[]; model?: ScheduledTaskModel | null }) {
    const file = /Arquivo desta vez: (.+)/.exec(input.text)?.[1] ?? "";
    const prompt = { sessionId: input.sessionId, text: input.text, model: input.model!, file: basename(file), files: input.files ?? [] };
    this.prompts.push(prompt);
    this.active.add(input.sessionId);
    this.running += 1;
    this.peak = Math.max(this.peak, this.running);
    void Promise.resolve(this.reply(prompt)).then((reply) => {
      const messages = this.history.get(input.sessionId) ?? [];
      const error = typeof reply === "object" && "error" in reply ? reply.error : null;
      const text = typeof reply === "string" ? reply : "stopped" in reply ? reply.stopped : null;
      messages.push({
        info: { id: `msg_${messages.length}`, role: "assistant", time: { created: 1, completed: 2 }, ...(error ? { error } : {}) },
        parts: text === null ? [] : [{ type: "text", text }, { type: "step-finish", reason: typeof reply === "string" ? "stop" : "tool-calls" }],
      });
      this.history.set(input.sessionId, messages);
      this.active.delete(input.sessionId);
      this.running -= 1;
    });
  }
  async status() { return Object.fromEntries([...this.active].map((id) => [id, { type: "busy" }])); }
  async messages(id: string) { return [...(this.history.get(id) ?? [])]; }
  async abort() {}
  async session(id: string) { return { id, parentID: null, archived: false }; }
  async providers() { return this.catalog; }
  questions: EngineQuestion[] = [];
  servers: string[] = [];
  async connectors() { return this.servers; }
  configured: AutonomySessionRule[] = [];
  async toolRules() { return this.configured; }
  async pendingRequests() { return { permissions: this.permissions, questions: this.questions }; }
  async replyPermission(_session: string, id: string, reply: string, message?: string) {
    const asked = this.permissions.find((entry) => entry.id === id);
    this.permissions = this.permissions.filter((entry) => entry.id !== id);
    this.replies.get(id)?.({ reply, ...(message ? { message } : {}) });
    if (reply !== "reject") return;
    // The engine drops the others of the same conversation, without a reason.
    for (const other of this.permissions.filter((entry) => entry.sessionID === asked?.sessionID)) {
      this.permissions = this.permissions.filter((entry) => entry !== other);
      this.replies.get(other.id)?.({ reply });
    }
  }
  async rejectQuestion(_session: string, id: string) { this.questions = this.questions.filter((entry) => entry.id !== id); }
  async busySessions() { return this.busy; }
}

async function harness(options: Partial<ScheduledTaskSchedulerOptions> = {}) {
  const root = await mkdtempOutsideOsTemp("rocket-batch-");
  const profile = await mkdtempOutsideOsTemp("rocket-batch-profile-");
  cleanups.push(() => rm(root, { recursive: true, force: true }), () => rm(profile, { recursive: true, force: true }));
  const workspace: WorkspaceInfo = { id: "ws_1", name: "Demonstração", path: root, preset: "starter", workspaceType: "local" };
  const input = join(root, "entrada");
  await mkdir(input);
  const engine = new FakeEngine();
  const events: ScheduledTaskEvent[] = [];
  const clock = { offset: 0 };
  const open = async () => {
    const scheduler = new ScheduledTaskScheduler({
      store: new ScheduledTaskStore(profile),
      workspaces: () => [workspace],
      engineReady: () => true,
      engineFor: () => engine,
      resolveHostnameOrigin: async () => null,
      now: () => Date.now() + clock.offset,
      sleep: async () => { await Bun.sleep(0); },
      turn: { pollIntervalMs: 1, settledPolls: 1, turnTimeoutMs: 20_000, idleTimeoutMs: 20_000, startTimeoutMs: 2_000 },
      ...options,
    });
    await scheduler.updateSettings({ locale: "pt-BR", externalProviderPolicy: "follow" });
    scheduler.onEvent((event) => events.push(event));
    cleanups.push(() => scheduler.stop());
    return scheduler;
  };
  const files = async (count: number, extension = "txt") => {
    for (let index = 1; index <= count; index += 1) await writeFile(join(input, `f${index}.${extension}`), `conteúdo ${index}`);
  };
  const task = (batch: Partial<ScheduledTaskBatchInput> = {}, overrides: Partial<ScheduledTaskInput> = {}): ScheduledTaskInput => ({
    sessionId: "ses_task",
    prompt: "Resuma {{arquivo}}",
    schedule: { kind: "once", timezone: TIMEZONE, at: Date.now() },
    startNow: true,
    model: NETWORK,
    batch: { source: { kind: "folder", path: input, extensions: [], recursive: true }, ...batch },
    ...overrides,
  });
  return { root, profile, workspace, input, engine, events, clock, open, files, task };
}

async function until(scheduler: ScheduledTaskScheduler, id: string, done: (task: ScheduledTaskView) => boolean) {
  for (let index = 0; index < 8_000; index += 1) {
    const { task } = await scheduler.detail("ws_1", id);
    if (done(task)) return task;
    await Bun.sleep(2);
  }
  throw new Error("The batch did not reach the expected state");
}
const ended = (task: ScheduledTaskView) => !task.activeRun;
const paused = (task: ScheduledTaskView) => task.activeRun?.status === "paused" && task.activeRun.batch?.running === 0;
const settle = () => Bun.sleep(30);

async function tree(folder: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const names: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) names.push(...await tree(join(folder, entry.name), `${prefix}${entry.name}/`));
    else names.push(`${prefix}${entry.name}`);
  }
  return names.sort();
}

describe("batch of files", () => {
  test("answers every file in its own child conversation and writes the results", async () => {
    const h = await harness();
    await h.files(3);
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task());
    const task = await until(scheduler, created.id, ended);
    expect(task.state).toBe("completed");
    expect(task.lastRun).toMatchObject({ status: "succeeded", batch: { total: 3, done: 3, failed: 0, remaining: 0, moved: 0 } });
    expect(h.engine.created.map((session) => session.parentID)).toEqual(["ses_task", "ses_task", "ses_task"]);
    expect(h.engine.created[0]!.rules).toContainEqual({ permission: "edit", pattern: "*", action: "ask" });
    const first = h.engine.prompts.find((prompt) => prompt.file === "f1.txt")!;
    expect(first.text).toStartWith("Resuma f1.txt\n");
    expect(fileURLToPath(first.files[0]!.url)).toBe(join(h.input, "f1.txt"));

    const { batch, id: runId } = task.lastRun!;
    expect(dirname(batch!.outputDirectory)).toBe(join(h.input, "Resultados"));
    expect(await readFile(join(batch!.outputDirectory, "f2", "f2.md"), "utf8")).toBe("Resposta de f2.txt\n");
    const csv = await readFile(batch!.csvPath!, "utf8");
    expect(csv.split("\r\n").slice(0, 2)).toEqual([
      '\uFEFF"Arquivo";"Situação";"Modelo";"Resposta"',
      '"f1.txt";"Concluído";"pleiades/chat";"Resposta de f1.txt"',
    ]);
    expect(await tree(h.input)).toContain("f1.txt");
    const page = await scheduler.batchItems("ws_1", task.id, runId, 0);
    expect(page.items.map((item) => [item.name, item.status])).toEqual([["f1.txt", "done"], ["f2.txt", "done"], ["f3.txt", "done"]]);
    expect((await scheduler.batchItems("ws_1", task.id, runId, page.revision)).items).toEqual([]);
    await settle();
    expect(h.events.map((event) => event.type)).toEqual(["finished"]);
  });

  test("keeps four parallel answers and generated files with the right input", async () => {
    const h = await harness();
    await h.files(40);
    h.engine.reply = async (prompt) => {
      const folder = /só deste arquivo: (.+)/.exec(prompt.text)![1]!;
      await Bun.sleep(Math.random() * 12);
      await writeFile(join(folder, "saida.csv"), prompt.file);
      return `Resposta de ${prompt.file}`;
    };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ output: "both" }));
    const task = await until(scheduler, created.id, ended);
    expect(h.engine.peak).toBe(4);
    expect(task.lastRun!.batch).toMatchObject({ done: 40 });
    const { items } = await scheduler.batchItems("ws_1", task.id, task.lastRun!.id, 0);
    for (const item of items) {
      expect(item.preview).toBe(`Resposta de ${item.name}`);
      const generated = item.files.find((file) => file.path.endsWith("saida.csv"))!;
      expect(await readFile(generated.path, "utf8")).toBe(item.name);
      const session = h.engine.created.find((candidate) => candidate.id === item.sessionId)!;
      expect(session.title).toBe(`Resuma {{arquivo}} · ${item.name}`);
    }
  });

  test("continues after a shutdown without repeating what was finished", async () => {
    const h = await harness();
    await h.files(12);
    const first = await h.open();
    const created = await first.create(h.workspace, h.task({ moveProcessed: true }, { model: LOCAL }));
    await until(first, created.id, (task) => (task.activeRun?.batch?.done ?? 0) >= 5);
    await first.stop();
    const before = h.engine.prompts.length;

    const second = await h.open();
    await second.tick();
    const waiting = (await second.detail("ws_1", created.id)).task;
    expect(waiting).toMatchObject({ indicator: "attention", pending: { kind: "interrupted" }, activeRun: { status: "paused" } });
    const done = waiting.activeRun!.batch!.done;
    expect(done).toBeGreaterThanOrEqual(5);
    await second.tick();
    await settle();
    expect(h.engine.prompts).toHaveLength(before);

    await second.resolvePending("ws_1", created.id, { action: "run" });
    const task = await until(second, created.id, ended);
    expect(task.lastRun).toMatchObject({ status: "succeeded", batch: { total: 12, done: 12, moved: 12 } });
    expect(h.engine.prompts.slice(before)).toHaveLength(12 - done);
    expect((await tree(h.input)).filter((name) => name.startsWith("Processados/"))).toHaveLength(12);
  });

  test("retries only the files that failed", async () => {
    const h = await harness();
    await h.files(6);
    let broken = true;
    h.engine.reply = (prompt) => broken && ["f2.txt", "f5.txt"].includes(prompt.file)
      ? { error: { name: "UnknownError", data: { message: "Formato inesperado" } } }
      : `Resposta de ${prompt.file}`;
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ moveProcessed: true }));
    const task = await until(scheduler, created.id, ended);
    expect(task.lastRun).toMatchObject({ status: "warnings", batch: { done: 4, failed: 2, moved: 4 } });
    // Two attempts for each of the two that failed.
    expect(h.engine.prompts).toHaveLength(8);
    expect((await tree(h.input)).filter((name) => !name.includes("/"))).toEqual(["f2.txt", "f5.txt"]);
    const csv = task.lastRun!.batch!.csvPath!;
    expect(await readFile(csv, "utf8")).toContain('"f2.txt";"Falhou";"pleiades/chat";"Formato inesperado"');

    broken = false;
    await scheduler.retryBatchFailures("ws_1", task.id, task.lastRun!.id);
    const retried = await until(scheduler, created.id, ended);
    expect(retried.lastRun).toMatchObject({ id: task.lastRun!.id, status: "succeeded", batch: { done: 6, failed: 0, moved: 6 } });
    expect(h.engine.prompts.slice(8).map((prompt) => prompt.file).sort()).toEqual(["f2.txt", "f5.txt"]);
    expect(retried.lastRun!.batch!.csvPath).toBe(csv);
    expect(await readFile(csv, "utf8")).not.toContain("Falhou");
  });

  test("hands the rest to the fallback when the provider goes away", async () => {
    const h = await harness();
    await h.files(15);
    h.engine.reply = (prompt) => prompt.model.providerID === "pleiades" && h.engine.prompts.length > 6 ? DOWN : `Resposta de ${prompt.file}`;
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({}, { fallbackModel: LOCAL }));
    const task = await until(scheduler, created.id, ended);
    expect(task.lastRun).toMatchObject({
      status: "succeeded",
      fallback: { code: "server_unavailable" },
      batch: { done: 15, failed: 0, model: LOCAL },
    });
    const { items } = await scheduler.batchItems("ws_1", task.id, task.lastRun!.id, 0);
    const main = items.filter((item) => item.model!.providerID === "pleiades").map((item) => item.name);
    expect(main).toHaveLength(6);
    // What the main model finished was not asked again.
    const fallback = h.engine.prompts.filter((prompt) => prompt.model.providerID === "ollama").map((prompt) => prompt.file);
    expect(fallback).toHaveLength(9);
    expect(fallback.some((name) => main.includes(name))).toBe(false);
  });

  test("pauses with one notice when there is no fallback, then continues", async () => {
    const h = await harness();
    await h.files(10);
    let down = false;
    h.engine.reply = (prompt) => {
      if (h.engine.prompts.length > 3 && !down) down = h.engine.prompts.length < 5;
      return down ? DOWN : `Resposta de ${prompt.file}`;
    };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({}, { model: LOCAL }));
    const stopped = await until(scheduler, created.id, paused);
    await settle();
    expect(stopped.activeRun!.batch).toMatchObject({ done: 3, failed: 0, remaining: 7, pause: { code: "server_unavailable" } });
    expect(stopped.indicator).toBe("attention");
    expect(h.events.map((event) => event.type)).toEqual(["attention"]);
    h.engine.reply = (prompt) => `Resposta de ${prompt.file}`;
    await scheduler.continueBatch("ws_1", created.id, stopped.activeRun!.id);
    const task = await until(scheduler, created.id, ended);
    expect(task).toMatchObject({ attention: null, lastRun: { status: "succeeded", batch: { done: 10 } } });
    await settle();
    expect(h.events.map((event) => event.type)).toEqual(["attention", "finished"]);
  });

  test("pauses, continues and cancels when the person asks", async () => {
    const h = await harness();
    await h.files(20);
    h.engine.reply = async (prompt) => { await Bun.sleep(5); return `Resposta de ${prompt.file}`; };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task());
    const running = await until(scheduler, created.id, (task) => (task.activeRun?.batch?.done ?? 0) >= 4);
    const runId = running.activeRun!.id;
    await scheduler.pauseBatch("ws_1", created.id, runId);
    // Continuing before the last files finish does not lose any worker.
    await scheduler.continueBatch("ws_1", created.id, runId);
    await scheduler.pauseBatch("ws_1", created.id, runId);
    const stopped = await until(scheduler, created.id, paused);
    const asked = h.engine.prompts.length;
    await settle();
    expect(h.engine.prompts).toHaveLength(asked);
    expect(stopped.activeRun!.batch!.done).toBe(asked);
    expect(stopped.indicator).toBe("paused");

    await scheduler.continueBatch("ws_1", created.id, runId);
    await until(scheduler, created.id, (task) => (task.activeRun?.batch?.done ?? 0) >= asked + 2);
    await scheduler.cancel("ws_1", created.id);
    const cancelled = (await scheduler.detail("ws_1", created.id)).task.lastRun!;
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.batch!.running).toBe(0);
    expect(cancelled.batch!.remaining).toBeGreaterThan(0);
    expect(await readFile(cancelled.batch!.csvPath!, "utf8")).toContain("Restante");

    await scheduler.continueBatch("ws_1", created.id, runId);
    const task = await until(scheduler, created.id, ended);
    expect(task.lastRun).toMatchObject({ status: "succeeded", batch: { done: 20 } });
  });

  test("tries three files first, moving nothing, and estimates the whole batch", async () => {
    const h = await harness();
    await h.files(9);
    h.engine.reply = async (prompt) => { await Bun.sleep(10); return `Resposta de ${prompt.file}`; };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ moveProcessed: true }, { testFirst: true }));
    const tested = await until(scheduler, created.id, ended);
    expect(tested.state).toBe("paused");
    expect(tested.lastRun).toMatchObject({ trigger: "test", status: "succeeded", batch: { test: true, total: 3, found: 9, done: 3, moved: 0 } });
    expect(tested.lastRun!.batch!.estimateMs).toBeGreaterThan(0);
    expect(h.engine.prompts.map((prompt) => prompt.file).sort()).toEqual(["f1.txt", "f5.txt", "f9.txt"]);
    expect((await tree(h.input)).some((name) => name.startsWith("Processados/"))).toBe(false);

    await scheduler.runNow("ws_1", created.id);
    const task = await until(scheduler, created.id, ended);
    expect(task).toMatchObject({ state: "completed", lastRun: { batch: { test: false, done: 9, moved: 9 } } });
  });

  test("reads the folder again on every run and takes only new or changed files", async () => {
    const h = await harness();
    await h.files(3);
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({}, {
      startNow: false,
      schedule: { kind: "daily", timezone: TIMEZONE, hour: 3, minute: 0 },
    }));
    await scheduler.runNow("ws_1", created.id);
    await until(scheduler, created.id, ended);
    expect(h.engine.prompts).toHaveLength(3);

    await writeFile(join(h.input, "f2.txt"), "outro conteúdo");
    await writeFile(join(h.input, "novo.txt"), "novo");
    h.engine.prompts.length = 0;
    await scheduler.runNow("ws_1", created.id);
    await until(scheduler, created.id, ended);
    expect(h.engine.prompts.map((prompt) => prompt.file).sort()).toEqual(["f2.txt", "novo.txt"]);

    await settle();
    h.events.length = 0;
    await scheduler.runNow("ws_1", created.id);
    const quiet = await until(scheduler, created.id, ended);
    expect(quiet.lastRun).toMatchObject({ status: "succeeded", seen: true, batch: { total: 0, found: 4 } });
    expect(h.events).toEqual([]);
    expect(await readdir(join(h.input, "Resultados"))).toHaveLength(2);
  });

  test("moves only finished files, keeps folders, replaces nothing and brings them back", async () => {
    const h = await harness();
    await h.files(3);
    await mkdir(join(h.input, "sub"));
    await writeFile(join(h.input, "sub", "f1.txt"), "da subpasta");
    await mkdir(join(h.input, "Processados"));
    await writeFile(join(h.input, "Processados", "f1.txt"), "já estava aqui");
    h.engine.reply = (prompt) => prompt.file === "f3.txt" ? "" : "ok";
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ moveProcessed: true }));
    const task = await until(scheduler, created.id, ended);
    const listed = (await tree(h.input)).filter((name) => !name.startsWith("Resultados/"));
    expect(listed).toEqual(["Processados/f1 (2).txt", "Processados/f1.txt", "Processados/f2.txt", "Processados/sub/f1.txt", "f3.txt"]);
    expect(await readFile(join(h.input, "Processados", "f1.txt"), "utf8")).toBe("já estava aqui");
    expect(await readFile(join(h.input, "Processados", "f1 (2).txt"), "utf8")).toBe("conteúdo 1");

    await writeFile(join(h.input, "f2.txt"), "chegou depois");
    expect(await scheduler.returnBatchFiles("ws_1", task.id, task.lastRun!.id)).toEqual({ returned: 3, failed: 0 });
    const back = (await tree(h.input)).filter((name) => !name.startsWith("Resultados/"));
    expect(back).toEqual(["Processados/f1.txt", "f1.txt", "f2 (2).txt", "f2.txt", "f3.txt", "sub/f1.txt"]);
    expect(await readFile(join(h.input, "f2.txt"), "utf8")).toBe("chegou depois");
    expect((await scheduler.detail("ws_1", task.id)).task.lastRun!.batch).toMatchObject({ moved: 0, returned: 3 });
  });

  test("takes the workspace folder itself as the source", async () => {
    const h = await harness();
    for (const path of [
      "a.txt", "sub/b.txt", ".segredo.txt", ".git/config.txt", ".rocket/estado.txt", "sub/.git/x.txt",
      "Resultados/r.txt", "Processados/p.txt", "entrada/Resultados/lote/r.txt", "entrada/Processados/p.txt",
    ]) {
      await mkdir(dirname(join(h.root, path)), { recursive: true });
      await writeFile(join(h.root, path), path);
    }
    const before = await tree(join(h.root, ".git"));
    let writes: string[] = [];
    h.engine.reply = async (prompt) => {
      const policy = (await readAutonomySessionPolicy(h.root, prompt.sessionId))!;
      const output = /só deste arquivo: (.+)/.exec(prompt.text)![1]!;
      const write = (path: string) => evaluateAutonomyPermission(policy, { type: "edit", metadata: { filepath: path } }, h.root).action;
      writes = [join(output, "x.json"), join(h.root, "a.txt"), join(h.root, "novo.txt"), join(h.root, ".rocket", "estado.txt")].map(write);
      return "ok";
    };
    const source = { kind: "folder" as const, path: h.root, extensions: [], recursive: true };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ source, output: "both", moveProcessed: true }));
    const task = await until(scheduler, created.id, ended);
    expect(h.engine.prompts.map((prompt) => prompt.file).sort()).toEqual(["a.txt", "b.txt"]);
    expect(writes).toEqual(["allow", "deny", "deny", "deny"]);
    expect(task.lastRun!.batch).toMatchObject({ total: 2, done: 2, moved: 2 });
    expect(await readFile(join(h.root, "Processados", "sub", "b.txt"), "utf8")).toBe("sub/b.txt");
    expect((await tree(join(h.root, "Resultados"))).some((name) => name.endsWith("a.md"))).toBe(true);
    expect(await tree(join(h.root, ".git"))).toEqual(before);
    // What the batch itself left behind is not a new file.
    const again = await scheduler.preview(h.workspace, { schedule: null, startNow: true, batch: { source }, model: LOCAL, fallbackModel: null, mode: "fully" });
    expect(again.batch).toMatchObject({ total: 0, unauthorizedPath: null });
    expect(await scheduler.returnBatchFiles("ws_1", task.id, task.lastRun!.id)).toEqual({ returned: 2, failed: 0 });
    expect(await readFile(join(h.root, "a.txt"), "utf8")).toBe("a.txt");
    expect(await readFile(join(h.root, "sub", "b.txt"), "utf8")).toBe("sub/b.txt");
  });

  test("asks for authorization before reading a folder outside the workspace", async () => {
    const outside = await mkdtempOutsideOsTemp("rocket-batch-outside-");
    cleanups.push(() => rm(outside, { recursive: true, force: true }));
    await writeFile(join(outside, "a.txt"), "a");
    let folders: string[] = [];
    const h = await harness({ authorizedFolders: async () => folders });
    const scheduler = await h.open();
    const batch = { source: { kind: "folder" as const, path: outside, extensions: [], recursive: false } };
    const look = () => scheduler.preview(h.workspace, { schedule: null, startNow: true, batch, model: LOCAL, fallbackModel: null, mode: "fully" });
    expect((await look()).batch).toMatchObject({ unauthorizedPath: outside, total: 0, types: {} });
    await expect(scheduler.create(h.workspace, h.task(batch))).rejects.toMatchObject({ code: "scheduled_task_batch_not_authorized" });
    // A link inside the workspace does not open another way in.
    await symlink(outside, join(h.root, "atalho"));
    await expect(scheduler.create(h.workspace, h.task({ source: { ...batch.source, path: join(h.root, "atalho") } })))
      .rejects.toMatchObject({ code: "scheduled_task_batch_not_authorized" });
    folders = [outside];
    expect((await look()).batch).toMatchObject({ unauthorizedPath: null, total: 1, types: { txt: 1 } });
  });

  test("asks for a new consent when other files would go to an external cloud", async () => {
    const h = await harness();
    await h.files(2);
    const scheduler = await h.open();
    await expect(scheduler.create(h.workspace, h.task({}, { model: EXTERNAL })))
      .rejects.toMatchObject({ code: "scheduled_task_external_consent_required" });
    const created = await scheduler.create(h.workspace, h.task({}, { model: EXTERNAL, confirmExternalModel: true }));
    await until(scheduler, created.id, ended);
    await expect(scheduler.update(h.workspace, created.id, { batch: { source: { kind: "files", paths: [join(h.input, "f1.txt")] } } }))
      .rejects.toMatchObject({ code: "scheduled_task_external_consent_required" });
  });

  test("blocks writing to the originals unless the option is on", async () => {
    const h = await harness();
    await h.files(1);
    const original = join(h.input, "f1.txt");
    let decisions: string[] = [];
    h.engine.reply = async (prompt) => {
      const policy = (await readAutonomySessionPolicy(h.root, prompt.sessionId))!;
      const write = (path: string) => evaluateAutonomyPermission(policy, { type: "edit", metadata: { filepath: path } }, h.root).action;
      decisions = [write(original), write(join(h.input, "Resultados", "outro.md")), write(join(h.root, "solto.md")),
        forbiddenToolTarget(policy, "openwork_spreadsheet_write", { path: "entrada/f1.txt" }, h.root) ? "deny" : "allow"];
      return "ok";
    };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task());
    await until(scheduler, created.id, ended);
    expect(decisions).toEqual(["deny", "deny", "deny", "deny"]);
    await scheduler.update(h.workspace, created.id, { startNow: true, batch: { ...h.task().batch!, editOriginals: true } });
    await until(scheduler, created.id, ended);
    expect(decisions).toEqual(["allow", "deny", "deny", "allow"]);
  });

  test("goes on after a refused command, in a folder without Git outside the workspace", async () => {
    const outside = await mkdtempOutsideOsTemp("rocket-batch-xml-");
    cleanups.push(() => rm(outside, { recursive: true, force: true }));
    for (let index = 1; index <= 3; index += 1) await writeFile(join(outside, `p${index}.xml`), "<Texto>Pedido negado. Permission denied.</Texto>");
    const h = await harness({ authorizedFolders: async () => [outside] });
    const refusals: Array<{ reply: string; message?: string }> = [];
    h.engine.reply = async (prompt) => {
      refusals.push(await h.engine.ask(prompt.sessionId, "bash", ["ls -la"], { command: "ls -la" }));
      if (!refusals.at(-1)!.message) return "";
      const target = join(/só deste arquivo: (.+)/.exec(prompt.text)![1]!, prompt.file.replace(".xml", ".json"));
      // Without Git, the engine names the file relative to the root of the disk.
      const write = await h.engine.ask(prompt.sessionId, "edit", [relative("/", target)], { filepath: target });
      if (write.reply !== "once") return "";
      await writeFile(target, "{}");
      return "O pedido foi negado (denied), não autorizado.";
    };
    const scheduler = await h.open();
    const source = { kind: "folder" as const, path: outside, extensions: ["xml"], recursive: false };
    const created = await scheduler.create(h.workspace, h.task({ source, output: "both" }));
    const { lastRun } = await until(scheduler, created.id, ended);
    expect(lastRun!.batch).toMatchObject({ done: 3, blocked: 0, failed: 0 });
    expect(lastRun!.status).toBe("succeeded");
    expect(await readFile(lastRun!.batch!.csvPath!, "utf8")).toContain('"p1.xml";"Concluído"');
    expect(refusals.every((entry) => entry.reply === "reject" && entry.message?.includes("autonomy policy"))).toBe(true);
    const { items } = await scheduler.batchItems("ws_1", created.id, lastRun!.id, 0);
    expect(items.map((item) => item.warnings)).toEqual([[], [], []]);
    expect(items[0]!.blockedOperations).toEqual(["shell: ls -la"]);
    expect(items[0]!.files.map((file) => basename(file.path)).sort()).toEqual(["p1.json", "p1.md"]);
  });

  test("pauses after five files blocked in a row and says why", async () => {
    const h = await harness();
    await h.files(20);
    h.engine.reply = async (prompt) => {
      await h.engine.ask(prompt.sessionId, "bash", ["python3 x.py"], { command: "python3 x.py" });
      return "";
    };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({}, { fallbackModel: LOCAL }));
    const task = await until(scheduler, created.id, paused);
    const { batch, fallback } = task.activeRun!;
    expect(batch!.blocked).toBeGreaterThanOrEqual(5);
    expect(batch!.blocked).toBeLessThan(12);
    expect(batch!.pause).toMatchObject({ code: "repeated:operation_blocked" });
    expect(batch!.pause!.message).toContain("Executar scripts");
    expect(fallback).toBeNull();
    await settle();
    expect(h.events.map((event) => event.type)).toEqual(["attention"]);
  });

  test("finishes a file whose parallel requests fell together, keeping what is refused", async () => {
    const h = await harness();
    await h.files(2);
    const answers: string[][] = [];
    h.engine.reply = async (prompt) => {
      const target = join(h.input, "Resultados", "x");
      if (!prompt.file) {
        const folder = /só deste arquivo: (.+)/.exec(h.engine.prompts.find((entry) => entry.sessionId === prompt.sessionId)!.text)![1]!;
        const write = await h.engine.ask(prompt.sessionId, "edit", [join(folder, "a.json")], { filepath: join(folder, "a.json") });
        if (write.reply === "once") await writeFile(join(folder, "a.json"), "{}");
        return "Pronto";
      }
      const replies = await Promise.all([
        h.engine.ask(prompt.sessionId, "bash", ["ls"], { command: "ls -la" }),
        h.engine.ask(prompt.sessionId, "edit", [target], { filepath: target }),
      ]);
      answers.push(replies.map((entry) => entry.reply));
      return { stopped: "" };
    };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ output: "both" }));
    const { lastRun } = await until(scheduler, created.id, ended);
    expect(lastRun).toMatchObject({ status: "succeeded", batch: { done: 2, blocked: 0 } });
    expect(answers).toEqual([["reject", "reject"], ["reject", "reject"]]);
    expect(h.engine.prompts).toHaveLength(4);
    expect(h.engine.created).toHaveLength(2);
    expect(existsSync(join(h.input, "Resultados", "x"))).toBe(false);
  });

  test("a question at the end does not block a file already delivered", async () => {
    const h = await harness();
    await h.files(1);
    h.engine.reply = async (prompt) => {
      const folder = /só deste arquivo: (.+)/.exec(prompt.text)?.[1];
      if (folder) await writeFile(join(folder, "a.json"), "{}");
      const id = `que_${h.engine.prompts.length}`;
      h.engine.questions = [{ id, sessionID: prompt.sessionId }];
      while (h.engine.questions.length) await Bun.sleep(1);
      return { stopped: "" };
    };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ output: "both" }));
    const { lastRun } = await until(scheduler, created.id, ended);
    expect(lastRun!.batch).toMatchObject({ done: 1, blocked: 0, failed: 0 });
    // The answer the person asked for is missing, so that one shows.
    expect(lastRun!.status).toBe("warnings");
    const { items } = await scheduler.batchItems("ws_1", created.id, lastRun!.id, 0);
    expect(items[0]).toMatchObject({ warnings: ["no_answer"], blockedOperations: [] });
    expect(h.engine.prompts).toHaveLength(4);
  });

  test("keeps the internet off unless the person turns it on", async () => {
    const h = await harness();
    await h.files(1);
    h.engine.servers = ["meu servidor"];
    const seen: string[][] = [];
    h.engine.reply = async (prompt) => {
      const policy = (await readAutonomySessionPolicy(h.root, prompt.sessionId))!;
      seen.push(["webfetch", "browser_open", "read"].map((tool) => (refusedToolCall(policy, tool, {}, h.root) ? "off" : "on")));
      return "ok";
    };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task());
    expect(created.batch!.allowWeb).toBe(false);
    await until(scheduler, created.id, ended);
    const denied = (index: number) => h.engine.created[index]!.rules!.filter((rule) => rule.action === "deny").map((rule) => rule.permission);
    expect(denied(0)).toEqual(["task", "webfetch", "websearch", "codesearch", "browser_*", "openwork_execute", "meu_servidor_*", "bash"]);
    expect(h.engine.prompts[0]!.text).toContain("não leve o conteúdo do arquivo para fora");
    await scheduler.update(h.workspace, created.id, { startNow: true, batch: { ...h.task().batch!, allowWeb: true } });
    await until(scheduler, created.id, ended);
    expect(denied(1)).toEqual(["task", "bash"]);
    expect(seen).toEqual([["off", "off", "on"], ["on", "on", "on"]]);
  });

  /** Asks for a command as the plugin does, writing the refusal to the journal. */
  async function command(h: Awaited<ReturnType<typeof harness>>, prompt: Prompt, line: string) {
    const hooks = await OpenWorkAutonomy({ directory: h.root });
    return await hooks["tool.execute.before"]({ tool: "bash", sessionID: prompt.sessionId, callID: "c" }, { args: { command: line } })
      .then(() => true, () => false);
  }

  test("allows what was refused in this task and repeats only those files", async () => {
    const h = await harness();
    await h.files(3);
    h.engine.configured = [{ permission: "*", pattern: "*", action: "allow" }, { permission: "bash", pattern: "rm *", action: "deny" }];
    h.engine.reply = async (prompt) => {
      if (prompt.file === "f1.txt") return "ok";
      const done = await command(h, prompt, `mkdir "${/só deste arquivo: (.+)/.exec(prompt.text)![1]}/dados"`);
      return done ? "ok" : "";
    };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ output: "both" }, { packs: ["consult"] }));
    const first = await until(scheduler, created.id, ended);
    const runId = first.lastRun!.id;
    expect(first.lastRun!.batch).toMatchObject({
      done: 1, blocked: 2, denied: [{ action: "create_folder", packs: ["organize"], files: 2, done: 0 }],
    });
    const { items } = await scheduler.batchItems("ws_1", created.id, runId, 0);
    expect(items[1]!.error!.message).toContain("O modelo quis criar uma pasta");
    // What the engine configuration refuses stays refused.
    const bash = h.engine.created[0]!.rules!.filter((rule) => rule.permission === "bash");
    expect(bash).toEqual([
      { permission: "bash", pattern: "*", action: "ask" }, { permission: "bash", pattern: "*", action: "ask" }, { permission: "bash", pattern: "rm *", action: "deny" },
    ]);

    const kept = await scheduler.decidePacks(h.workspace, created.id, { action: "keep", packs: ["organize"], runId });
    expect(kept).toMatchObject({ keptBlocked: ["organize"], packs: ["consult"] });
    const prompts = h.engine.prompts.length;
    await scheduler.decidePacks(h.workspace, created.id, { action: "allow", packs: ["organize"], runId });
    const second = await until(scheduler, created.id, ended);
    expect(second).toMatchObject({ packs: ["consult", "organize"], keptBlocked: [] });
    expect(second.lastRun).toMatchObject({ id: runId, batch: { done: 3, blocked: 0, denied: [] } });
    expect(h.engine.prompts.slice(prompts).map((prompt) => prompt.file).sort()).toEqual(["f2.txt", "f3.txt"]);
    // The workspace did not change.
    expect((await readAutonomyConfig(h.root)).packs).toEqual(["consult"]);
  });

  test("repeats a file that ended with a warning unless its original was moved", async () => {
    for (const moveProcessed of [false, true]) {
      const h = await harness();
      await h.files(2);
      h.engine.reply = async (prompt) => ((await command(h, prompt, "ls")) ? "depois" : "antes");
      const scheduler = await h.open();
      const created = await scheduler.create(h.workspace, h.task({ output: "both", moveProcessed }, { packs: [] }));
      const first = await until(scheduler, created.id, ended);
      expect(first.lastRun!.batch).toMatchObject({ done: 2, denied: [moveProcessed ? { files: 0, done: 2 } : { files: 2, done: 0 }] });
      const prompts = h.engine.prompts.length;
      await scheduler.decidePacks(h.workspace, created.id, { action: "allow", packs: ["consult"], runId: first.lastRun!.id });
      await until(scheduler, created.id, ended);
      expect(h.engine.prompts.length - prompts).toBe(moveProcessed ? 0 : 2);
    }
  });

  test("shows the refusal of a test and tests again once it is allowed", async () => {
    const h = await harness();
    await h.files(5);
    h.engine.reply = async (prompt) => (await command(h, prompt, "ls") ? "ok" : "");
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({}, { packs: [], startNow: false, testFirst: true, schedule: { kind: "once", timezone: TIMEZONE, at: Date.now() + 3_600_000 } }));
    const tested = await until(scheduler, created.id, ended);
    expect(tested.lastRun!.batch).toMatchObject({ test: true, denied: [{ action: "list", packs: ["consult"], files: 3 }] });
    await scheduler.decidePacks(h.workspace, created.id, { action: "allow", packs: ["consult"], runId: tested.lastRun!.id });
    const again = await until(scheduler, created.id, (task) => ended(task) && task.lastRun!.id !== tested.lastRun!.id);
    expect(again.lastRun).toMatchObject({ trigger: "test", batch: { done: 3, blocked: 0 } });
  });

  test("the packs of the task decide the internet, the browser and the connectors", async () => {
    const h = await harness();
    await h.files(1);
    h.engine.servers = ["srv"];
    const scheduler = await h.open();
    await expect(scheduler.create(h.workspace, h.task({}, { packs: ["scripts"] }))).rejects.toThrow("confirmation");
    const created = await scheduler.create(h.workspace, h.task({}, { packs: ["web"] }));
    await until(scheduler, created.id, ended);
    const denied = (index: number) => h.engine.created[index]!.rules!.filter((rule) => rule.action === "deny").map((rule) => rule.permission);
    expect(denied(0)).toEqual(["task", "browser_*", "openwork_execute", "srv_*", "bash"]);
    await scheduler.update(h.workspace, created.id, {
      startNow: true, packs: ["consult", "browser"], batch: { ...h.task().batch!, allowConnectors: true },
    });
    const task = await until(scheduler, created.id, ended);
    expect(denied(1)).toEqual(["task", "webfetch", "websearch", "codesearch"]);
    expect(task.policyChange).toBeNull();
    await expect(scheduler.decidePacks(h.workspace, created.id, { action: "allow", packs: ["scripts"] })).rejects.toThrow("confirmation");
    const scripts = await scheduler.decidePacks(h.workspace, created.id, { action: "allow", packs: ["scripts"], confirmScripts: true });
    expect(scripts.packs).toEqual(["consult", "browser", "scripts"]);
  });

  test("a batch from before the packs keeps its internet and connectors when it gains one", async () => {
    const h = await harness();
    await h.files(1);
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ allowWeb: true }));
    await until(scheduler, created.id, ended);
    expect(created.packs).toBeUndefined();
    const changed = await scheduler.decidePacks(h.workspace, created.id, { action: "allow", packs: ["consult"] });
    expect(changed).toMatchObject({ packs: ["consult", "web", "browser"], batch: { allowConnectors: true } });
  });

  test("turning the internet off in a paused batch holds for the files that remain", async () => {
    const h = await harness();
    await h.files(20);
    h.engine.reply = async (prompt) => { await Bun.sleep(5); return `Resposta de ${prompt.file}`; };
    const scheduler = await h.open();
    const input = h.task({ allowWeb: true });
    const created = await scheduler.create(h.workspace, input);
    const running = await until(scheduler, created.id, (task) => (task.activeRun?.batch?.done ?? 0) >= 4);
    const runId = running.activeRun!.id;
    await scheduler.pauseBatch("ws_1", created.id, runId);
    await until(scheduler, created.id, paused);
    const before = h.engine.created.length;
    const changed = await scheduler.update(h.workspace, created.id, { batch: { ...input.batch!, allowWeb: false } });
    expect(changed.activeRun).toMatchObject({ id: runId, status: "paused" });
    await scheduler.continueBatch("ws_1", created.id, runId);
    const task = await until(scheduler, created.id, ended);
    expect(task.lastRun!.batch).toMatchObject({ done: 20, failed: 0 });
    const offline = h.engine.created.map(({ rules }) => rules!.some((rule) => rule.action === "deny" && rule.permission === "webfetch"));
    expect(before).toBeLessThan(20);
    expect(offline).toEqual(offline.map((_, index) => index >= before));
  });

  test("shows new permissions and gives them only after the person confirms", async () => {
    const h = await harness();
    await h.files(1);
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task());
    await until(scheduler, created.id, ended);
    const read = async () => (await scheduler.detail("ws_1", created.id)).task;
    expect((await read()).policyChange).toBeNull();
    await writeAutonomyConfig(h.root, { operations: ["read", "write", "question", "shell"], allowedCommands: ["ls *"] });
    const { policyChange, policy } = await read();
    expect(policy.operations).not.toContain("shell");
    // The internet is off in the batch, so losing it there changes nothing.
    expect(policyChange).toMatchObject({
      added: { operations: ["shell"], allowedCommands: ["ls *"], allowedDirectories: [] },
      removed: { operations: [], allowedCommands: [] },
    });
    // What came after the confirmation on screen is not included.
    await writeAutonomyConfig(h.root, { operations: ["read", "write", "question", "shell"], allowedCommands: ["ls *", "rm *"] });
    const updated = await scheduler.updatePolicy(h.workspace, created.id, policyChange!.current);
    expect(updated.policy).toMatchObject({ allowedCommands: ["ls *"] });
    expect(updated.policy.operations).toContain("shell");
    expect(updated.policyChange!.added.allowedCommands).toEqual(["rm *"]);
  });

  test("names the result folders after the files without mixing them", () => {
    expect(itemFolderNames(["a.xml", "b.xml", "b.pdf", "c.txt", "c/d.txt", "e", "g.txt", "g.txt.md"]))
      .toEqual(["a", "b.xml", "b.pdf", "c.txt", "c/d", "e", "g", "g.txt.md"]);
  });

  test("takes the person's refusal as final and says where to answer", async () => {
    const { files, engine, open, task, workspace } = await harness();
    await files(2);
    const scheduler = await open();
    let refuse = () => {};
    engine.reply = (prompt) => {
      if (prompt.file !== "f1.txt") return "ok";
      const id = `per_${engine.prompts.length}`;
      engine.permissions.push({ id, sessionID: prompt.sessionId, permission: "bash", patterns: ["rm f1.txt"], metadata: {} } as EnginePermission);
      return new Promise<string>((resolve) => { refuse = () => { engine.permissions = []; resolve(""); }; });
    };
    const created = await scheduler.create(workspace, task({}, { mode: "semi" }));
    const waiting = await until(scheduler, created.id, (view) => view.activeRun?.status === "waiting" && view.activeRun.sessionId !== null);
    expect(waiting.activeRun!.sessionId).toBe(engine.prompts.find((prompt) => prompt.file === "f1.txt")!.sessionId);
    refuse();
    const done = await until(scheduler, created.id, (view) => view.activeRun === null);
    expect(done.lastRun!.batch).toMatchObject({ done: 1, blocked: 1, failed: 0 });
    expect(engine.prompts.filter((prompt) => prompt.file === "f1.txt")).toHaveLength(1);
  });

  test("does not trust or move a file that changed while it was processed", async () => {
    const h = await harness();
    await h.files(1);
    h.engine.reply = async (prompt) => { await writeFile(join(h.input, prompt.file), "a pessoa salvou de novo"); return "ok"; };
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ moveProcessed: true }));
    const task = await until(scheduler, created.id, ended);
    expect(task.lastRun).toMatchObject({ status: "failed", error: { code: "original_changed" }, batch: { failed: 1, moved: 0 } });
    expect(existsSync(join(h.input, "f1.txt"))).toBe(true);
  });

  test("leaves the slot to a scheduled task and to the person's conversation", async () => {
    const h = await harness();
    await h.files(6);
    h.engine.busy = [{ id: "ses_person", providerID: "ollama" }];
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({}, { model: LOCAL }));
    await Bun.sleep(80);
    expect(h.engine.prompts).toHaveLength(0);
    h.engine.busy = [];
    const task = await until(scheduler, created.id, ended);
    expect(task.lastRun!.batch).toMatchObject({ done: 6 });

    const slots = new ExecutionSlots();
    const { signal } = new AbortController();
    const release = await slots.acquire("ollama", () => 1, signal);
    const order: string[] = [];
    const wait = (name: string, priority: number) => slots.acquire("ollama", () => 1, signal, priority).then((free) => { order.push(name); free(); });
    const waiting = [wait("lote 1", SLOT_PRIORITY.batch), wait("lote 2", SLOT_PRIORITY.batch), wait("tarefa", SLOT_PRIORITY.task)];
    release();
    await Promise.all(waiting);
    expect(order).toEqual(["tarefa", "lote 1", "lote 2"]);
  }, 15_000);

  test("processes a thousand files with one line of state per change", async () => {
    const h = await harness();
    await h.files(1_000);
    const scheduler = await h.open();
    const created = await scheduler.create(h.workspace, h.task({ moveProcessed: true }));
    const task = await until(scheduler, created.id, ended);
    expect(task.lastRun).toMatchObject({ status: "succeeded", batch: { total: 1_000, done: 1_000, moved: 1_000 } });
    const { items } = await scheduler.batchItems("ws_1", task.id, task.lastRun!.id, 0);
    expect(items.every((item) => item.preview === `Resposta de ${item.name}`)).toBe(true);
    expect((await readFile(task.lastRun!.batch!.csvPath!, "utf8")).trimEnd().split("\r\n")).toHaveLength(1_001);
    // The task file stays small however large the batch.
    const [name] = await readdir(join(h.profile, "tasks"));
    expect((await stat(join(h.profile, "tasks", name!))).size).toBeLessThan(10_000);
  }, 120_000);
});

describe("batch files", () => {
  test("filters by type and leaves out hidden, linked-out and result files", async () => {
    const h = await harness();
    const outside = join(h.root, "fora");
    await mkdir(join(h.input, "sub", ".oculta"), { recursive: true });
    await mkdir(join(h.input, "Resultados"));
    await mkdir(outside);
    for (const path of ["b10.PDF", "b2.pdf", "nota.txt", ".segredo.pdf", "~$aberto.docx", "sub/c.pdf", "sub/.oculta/d.pdf", "Resultados/r.pdf"]) {
      await writeFile(join(h.input, path), path);
    }
    await writeFile(join(outside, "x.pdf"), "x");
    await symlink(join(outside, "x.pdf"), join(h.input, "link-fora.pdf"));
    await symlink(join(h.input, "sub", "c.pdf"), join(h.input, "link-dentro.pdf"));
    await symlink(outside, join(h.input, "pasta-fora"));
    const names = async (extensions: string[], recursive: boolean) =>
      (await scanBatchFiles({ kind: "folder", path: h.input, extensions, recursive })).files.map((file) => file.name);
    expect(await names(["pdf"], true)).toEqual(["b2.pdf", "b10.PDF", "sub/c.pdf"]);
    expect(await names([], false)).toEqual(["b2.pdf", "b10.PDF", "nota.txt", "sub/c.pdf"]);
    expect((await scanBatchFiles({ kind: "folder", path: h.input, extensions: ["pdf"], recursive: true })).types).toEqual({ pdf: 3, txt: 1 });
  });

  test("moves across volumes only after checking the copy", async () => {
    const h = await harness();
    const from = join(h.input, "a.txt");
    const to = join(h.root, "destino", "a.txt");
    await writeFile(from, "original");
    await utimes(from, 1_700_000_000, 1_700_000_000);
    const linkFile = async () => { throw Object.assign(new Error("cross-device"), { code: "EXDEV" }); };
    await expect(moveWithoutOverwrite(from, to, { linkFile, copy: async (_from, target) => { await writeFile(target, "orig"); } }))
      .rejects.toThrow("does not match");
    await expect(moveWithoutOverwrite(from, to, { linkFile, copy: async (_from, target) => { await writeFile(target, "or"); throw new Error("disk full"); } }))
      .rejects.toThrow("disk full");
    expect(await readFile(from, "utf8")).toBe("original");
    expect(existsSync(to)).toBe(false);
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, "outro");
    expect(await moveWithoutOverwrite(from, to, { linkFile, copy: (source, target) => copyFile(source, target) })).toBe(join(h.root, "destino", "a (2).txt"));
    expect(existsSync(from)).toBe(false);
    expect((await stat(join(h.root, "destino", "a (2).txt"))).mtimeMs).toBe(1_700_000_000_000);
  });

  test("keeps spreadsheet cells from becoming formulas", () => {
    expect(["=1+1", "+55", "-2", "@a", " =x", 'diz "oi"', "ação"].map(csvCell))
      .toEqual(['"\'=1+1"', '"\'+55"', '"\'-2"', '"\'@a"', '"\' =x"', '"diz ""oi"""', '"ação"']);
  });

  test("cites the file and leaves the variables of the prompt library alone", () => {
    const text = batchPrompt({
      prompt: "Compare {{ arquivo }} com {{cliente}}", file: { name: "$& nota.txt", path: "/x/$& nota.txt" },
      outputFolder: "/r", output: "answer", editOriginals: false,
      packs: [], connectors: false, commands: ["ls *", "cat *"], web: false, attended: false, portuguese: true,
    });
    expect(text).toStartWith("Compare $& nota.txt com {{cliente}}\n");
    expect(text).toContain("Arquivo desta vez: /x/$& nota.txt");
    expect(text).toContain("sem encadear com &&, ; ou |: ls * | cat *");
    expect(text).toContain("Ninguém responderá perguntas.");
  });

  test("halves the parallelism under overload and raises it little by little", () => {
    let now = 0;
    const congestion = new ProviderCongestion(() => now);
    congestion.overloaded("p", 8);
    congestion.overloaded("p", 8);
    expect(congestion.limit("p", 8)).toBe(4);
    now = 11_000;
    congestion.overloaded("p", 8);
    expect(congestion.limit("p", 8)).toBe(2);
    for (let index = 0; index < 4; index += 1) congestion.succeeded("p", 8);
    expect(congestion.limit("p", 8)).toBe(3);
    for (let index = 0; index < 60; index += 1) congestion.succeeded("p", 8);
    expect(congestion.limit("p", 8)).toBe(8);
    expect(isOverloadMessage("Error 429: Too Many Requests")).toBe(true);
    expect(isOverloadMessage("connect ECONNREFUSED")).toBe(false);
  });
});
