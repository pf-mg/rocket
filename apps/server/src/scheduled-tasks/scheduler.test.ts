import { afterEach, describe, expect, test } from "bun:test";
import { readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ScheduledTaskInput, ScheduledTaskModel } from "@openwork/types/scheduled-tasks";

import { writeAutonomyConfig } from "../autonomy-policy.js";
import { mkdtempOutsideOsTemp } from "../test-workspace-root.js";
import type { WorkspaceInfo } from "../types.js";
import type { EnginePermission, EngineProvider, EngineQuestion, ScheduledTaskEngine } from "./executor.js";
import { scheduledTaskNotification } from "./notifications.js";
import { restrictPolicy } from "./policy.js";
import { ScheduledTaskScheduler, type ScheduledTaskEvent } from "./scheduler.js";
import { ScheduledTaskStore } from "./store.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Segunda-feira, 5 de janeiro de 2026, 08:00 em São Paulo. */
const START = Date.UTC(2026, 0, 5, 11);
const NINE = Date.UTC(2026, 0, 5, 12);
const TIMEZONE = "America/Sao_Paulo";
const LOCAL: ScheduledTaskModel = { providerID: "ollama", modelID: "qwen3" };
const INSTITUTIONAL: ScheduledTaskModel = { providerID: "pleiades", modelID: "chat" };
const EXTERNAL: ScheduledTaskModel = { providerID: "openai", modelID: "gpt" };

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

type Reply = string | { error: Record<string, unknown> } | { wait: Promise<string> };

class FakeEngine implements ScheduledTaskEngine {
  readonly prompts: Array<{ sessionId: string; text: string; model: ScheduledTaskModel }> = [];
  readonly created: Array<{ id: string; title: string; parentID?: string }> = [];
  readonly sessions = new Map<string, { id: string; parentID: string | null; archived: boolean }>([
    ["ses_task", { id: "ses_task", parentID: null, archived: false }],
    ["ses_other", { id: "ses_other", parentID: null, archived: false }],
  ]);
  catalog: EngineProvider[] = [
    { id: "ollama", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", models: ["qwen3"], connected: true },
    { id: "pleiades", name: "Pleiades", baseUrl: null, models: ["chat"], connected: true },
    { id: "openai", name: "OpenAI", baseUrl: null, models: ["gpt"], connected: true },
  ];
  permissions: EnginePermission[] = [];
  questions: EngineQuestion[] = [];
  readonly replies: Array<{ id: string; reply: string }> = [];
  running = 0;
  peak = 0;
  reply: (input: { sessionId: string; text: string; model: ScheduledTaskModel }) => Reply = () => "Pronto.";
  private readonly history = new Map<string, unknown[]>();
  private readonly busy = new Set<string>();

  async createSession(title: string, parentID?: string): Promise<string> {
    const id = `ses_run_${this.created.length + 1}`;
    this.created.push({ id, title, ...(parentID ? { parentID } : {}) });
    this.sessions.set(id, { id, parentID: parentID ?? null, archived: false });
    return id;
  }

  async prompt(input: { sessionId: string; text: string; model?: ScheduledTaskModel | null }): Promise<void> {
    const prompt = { sessionId: input.sessionId, text: input.text, model: input.model! };
    this.prompts.push(prompt);
    this.busy.add(input.sessionId);
    this.running += 1;
    this.peak = Math.max(this.peak, this.running);
    const reply = this.reply(prompt);
    const complete = (text: string, error?: Record<string, unknown>) => {
      const messages = this.history.get(input.sessionId) ?? [];
      messages.push({
        info: { id: `msg_${this.prompts.length}_${messages.length}`, role: "assistant", time: { created: 1, completed: 2 }, ...(error ? { error } : {}) },
        parts: text ? [{ type: "text", text }] : [],
      });
      this.history.set(input.sessionId, messages);
      this.busy.delete(input.sessionId);
      this.running -= 1;
    };
    if (typeof reply === "string") complete(reply);
    else if ("error" in reply) complete("", reply.error);
    else void reply.wait.then((text) => complete(text));
  }

  async status() {
    return Object.fromEntries([...this.busy].map((id) => [id, { type: "busy" }]));
  }
  async messages(id: string) { return this.history.get(id) ?? []; }
  async abort(): Promise<void> {}
  async session(id: string) { return this.sessions.get(id) ?? null; }
  async providers() { return this.catalog; }
  async pendingRequests() { return { permissions: this.permissions, questions: this.questions }; }
  async replyPermission(_session: string, id: string, reply: "once" | "reject") {
    this.replies.push({ id, reply });
    this.permissions = this.permissions.filter((request) => request.id !== id);
  }
  async rejectQuestion(_session: string, id: string) {
    this.replies.push({ id, reply: "reject" });
    this.questions = this.questions.filter((request) => request.id !== id);
  }
}

async function harness() {
  const root = await mkdtempOutsideOsTemp("rocket-scheduled-");
  const profile = await mkdtempOutsideOsTemp("rocket-scheduled-profile-");
  const workspace: WorkspaceInfo = { id: "ws_1", name: "Demonstração", path: root, preset: "starter", workspaceType: "local" };
  const engine = new FakeEngine();
  const clock = { now: START };
  const sleeps: number[] = [];
  const events: ScheduledTaskEvent[] = [];
  const open = () => {
    const scheduler = new ScheduledTaskScheduler({
      store: new ScheduledTaskStore(profile),
      workspaces: () => [workspace],
      engineReady: () => true,
      engineFor: () => engine,
      resolveHostnameOrigin: async () => null,
      now: () => clock.now,
      sleep: async (ms) => { sleeps.push(ms); },
      turn: { pollIntervalMs: 1, turnTimeoutMs: 5_000, idleTimeoutMs: 5_000, startTimeoutMs: 1_000 },
    });
    scheduler.onEvent((event) => events.push(event));
    cleanups.push(() => scheduler.stop());
    return scheduler;
  };
  cleanups.push(() => rm(root, { recursive: true, force: true }), () => rm(profile, { recursive: true, force: true }));
  const input = (overrides: Partial<ScheduledTaskInput> = {}): ScheduledTaskInput => ({
    sessionId: "ses_task",
    prompt: "Resuma os dados de ontem",
    schedule: { kind: "daily", timezone: TIMEZONE, hour: 9, minute: 0 },
    model: LOCAL,
    ...overrides,
  });
  const idle = async (scheduler: ScheduledTaskScheduler, id: string) => {
    for (let index = 0; index < 1_000; index += 1) {
      const detail = await scheduler.detail("ws_1", id);
      if (!detail.task.activeRun) {
        // The run is shown as finished just before its notice goes out.
        await Bun.sleep(10);
        return detail;
      }
      await Bun.sleep(2);
    }
    throw new Error("The run did not finish");
  };
  return { root, profile, workspace, engine, clock, sleeps, events, open, input, idle };
}

describe("scheduled tasks", () => {
  test("runs a daily task at nine in a child conversation and shows the result", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    expect(task).toMatchObject({ nextRunAt: NINE, indicator: "scheduled", mode: "fully" });

    h.clock.now = NINE - 1;
    await scheduler.tick();
    expect(h.engine.prompts).toHaveLength(0);

    h.clock.now = NINE + 10_000;
    h.engine.reply = () => "Ontem houve 12 registros.";
    await scheduler.tick();
    const { task: done, runs } = await h.idle(scheduler, task.id);
    expect(h.engine.prompts).toEqual([{ sessionId: "ses_run_1", text: "Resuma os dados de ontem", model: LOCAL }]);
    expect(h.engine.created[0]).toMatchObject({ parentID: "ses_task" });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: "succeeded",
      trigger: "scheduled",
      scheduledFor: NINE,
      sessionId: "ses_run_1",
      model: LOCAL,
      fallback: null,
      summary: "Ontem houve 12 registros.",
    });
    expect(done).toMatchObject({ indicator: "result", nextRunAt: NINE + DAY });
    expect((await scheduler.see("ws_1", task.id, runs[0]!.id)).indicator).toBe("scheduled");

    // The same occurrence never runs twice.
    await scheduler.tick();
    expect(h.engine.prompts).toHaveLength(1);
  });

  test("knows which conversation a run is using, only while it runs", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    const during: boolean[] = [];
    h.engine.reply = () => {
      during.push(scheduler.isActiveRunSession("ses_run_1"), scheduler.isActiveRunSession("ses_task"));
      return "Pronto.";
    };
    await scheduler.runNow("ws_1", task.id);
    await h.idle(scheduler, task.id);
    expect(during).toEqual([true, false]);
    expect(scheduler.isActiveRunSession("ses_run_1")).toBe(false);
  });

  test("asks one question after ten days closed and runs nothing before the answer", async () => {
    const h = await harness();
    const first = h.open();
    const task = await first.create(h.workspace, h.input());
    await first.stop();

    h.clock.now = NINE + 9 * DAY + 2 * HOUR;
    const scheduler = h.open();
    await scheduler.tick();
    await scheduler.tick();
    const detail = await scheduler.detail("ws_1", task.id);
    expect(h.engine.prompts).toHaveLength(0);
    expect(detail.task.pending).toMatchObject({ kind: "missed", scheduledFor: NINE + 9 * DAY, missedCount: 10 });
    expect(detail.task.indicator).toBe("attention");
    expect(detail.runs.map((run) => run.status)).toEqual(Array(9).fill("missed"));

    await scheduler.resolvePending("ws_1", task.id, { action: "run" });
    const answered = await h.idle(scheduler, task.id);
    expect(h.engine.prompts).toHaveLength(1);
    expect(answered.task.pending).toBeNull();
    expect(answered.runs.find((run) => run.status === "succeeded")).toMatchObject({ trigger: "late", scheduledFor: NINE + 9 * DAY });
  });

  test("counts up to five minutes as on time", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    h.clock.now = NINE + 5 * MINUTE;
    await scheduler.tick();
    expect((await h.idle(scheduler, task.id)).runs[0]?.trigger).toBe("scheduled");
    h.clock.now = NINE + DAY + 5 * MINUTE + 1;
    await scheduler.tick();
    expect((await scheduler.detail("ws_1", task.id)).task.pending?.scheduledFor).toBe(NINE + DAY);
    expect(h.engine.prompts).toHaveLength(1);
  });

  test("runs a late task without asking only when the option is on", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ runLateWithoutAsking: true }));
    h.clock.now = NINE + 3 * HOUR;
    await scheduler.tick();
    const { runs, task: view } = await h.idle(scheduler, task.id);
    expect(runs[0]).toMatchObject({ trigger: "late", status: "succeeded" });
    expect(view.pending).toBeNull();
  });

  test("postpones and skips missed times", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    h.clock.now = NINE + HOUR;
    await scheduler.tick();
    const postponed = await scheduler.resolvePending("ws_1", task.id, { action: "postpone", until: NINE + 2 * HOUR });
    expect(postponed).toMatchObject({ nextRunAt: NINE + 2 * HOUR, indicator: "scheduled" });
    h.clock.now = NINE + 2 * HOUR;
    await scheduler.tick();
    expect((await h.idle(scheduler, task.id)).runs[0]).toMatchObject({ trigger: "postponed", scheduledFor: NINE });

    h.clock.now = NINE + DAY + HOUR;
    await scheduler.tick();
    const skipped = await scheduler.resolvePending("ws_1", task.id, { action: "skip" });
    expect(skipped.pending).toBeNull();
    expect(h.engine.prompts).toHaveLength(1);
    expect((await scheduler.detail("ws_1", task.id)).runs.some((run) => run.status === "skipped")).toBe(true);

    await expect(scheduler.resolvePending("ws_1", task.id, { action: "skip" })).rejects.toMatchObject({ status: 409 });
  });

  test("asks again when the postponed time is lost too", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ schedule: { kind: "once", timezone: TIMEZONE, at: NINE } }));
    h.clock.now = NINE + HOUR;
    await scheduler.tick();
    await scheduler.resolvePending("ws_1", task.id, { action: "postpone", until: NINE + 2 * HOUR });
    h.clock.now = NINE + 5 * HOUR;
    await scheduler.tick();
    expect((await scheduler.detail("ws_1", task.id)).task).toMatchObject({
      state: "active",
      indicator: "attention",
      pending: { scheduledFor: NINE + 2 * HOUR, postponedUntil: null },
    });
    expect(h.engine.prompts).toHaveLength(0);
  });

  test("turns a run cut by the shutdown into a question instead of restarting it", async () => {
    const h = await harness();
    const first = h.open();
    const task = await first.create(h.workspace, h.input());
    h.engine.reply = () => ({ wait: new Promise(() => undefined) });
    h.clock.now = NINE;
    await first.tick();
    while (h.engine.prompts.length === 0) await Bun.sleep(1);
    await first.stop();

    const scheduler = h.open();
    await scheduler.tick();
    const detail = await scheduler.detail("ws_1", task.id);
    expect(detail.runs[0]).toMatchObject({ status: "interrupted", scheduledFor: NINE });
    expect(detail.task).toMatchObject({ indicator: "attention", pending: { kind: "interrupted", runId: detail.runs[0]!.id } });
    expect(h.engine.prompts).toHaveLength(1);
  });

  test("detects a run cut by a crash", async () => {
    const h = await harness();
    const first = h.open();
    const task = await first.create(h.workspace, h.input());
    h.engine.reply = () => ({ wait: new Promise(() => undefined) });
    h.clock.now = NINE;
    await first.tick();
    while (h.engine.prompts.length === 0) await Bun.sleep(1);
    // A second instance reads what a killed process would have left on disk.
    await rm(join(h.profile, "scheduler.lock"), { force: true });
    const scheduler = h.open();
    await scheduler.tick();
    expect((await scheduler.detail("ws_1", task.id)).task.pending?.kind).toBe("interrupted");
    expect(h.engine.prompts).toHaveLength(1);
  });

  test("skips and records an occurrence while the previous run is active", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    let finish = (_text: string) => {};
    h.engine.reply = () => ({ wait: new Promise((resolve) => { finish = resolve; }) });
    h.clock.now = NINE;
    await scheduler.tick();
    while (h.engine.prompts.length === 0) await Bun.sleep(1);
    h.clock.now = NINE + DAY;
    await scheduler.tick();
    finish("Ok");
    const { runs } = await h.idle(scheduler, task.id);
    expect(h.engine.prompts).toHaveLength(1);
    expect(runs.find((run) => run.status === "skipped")).toMatchObject({ error: { code: "previous_running" }, scheduledFor: NINE + DAY });
    await expect(scheduler.resume("ws_1", "tsk_missing")).rejects.toMatchObject({ status: 404 });
  });

  test("ends a single run and hides the clock after the result is opened", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ schedule: { kind: "once", timezone: TIMEZONE, at: NINE } }));
    h.clock.now = NINE;
    await scheduler.tick();
    const { task: done } = await h.idle(scheduler, task.id);
    expect(done).toMatchObject({ state: "completed", indicator: "result", nextRunAt: null });
    expect((await scheduler.see("ws_1", task.id, null)).indicator).toBeNull();
  });

  test("pauses, resumes without replaying, edits, deletes and keeps one task per session", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    await expect(scheduler.create(h.workspace, h.input())).rejects.toMatchObject({ code: "scheduled_task_exists" });
    expect((await scheduler.pause("ws_1", task.id)).indicator).toBe("paused");
    h.clock.now = NINE + 3 * DAY + HOUR;
    await scheduler.tick();
    const resumed = await scheduler.resume("ws_1", task.id);
    await scheduler.tick();
    expect(resumed).toMatchObject({ pending: null, nextRunAt: NINE + 4 * DAY });
    expect(h.engine.prompts).toHaveLength(0);

    const edited = await scheduler.update(h.workspace, task.id, {
      name: "Resumo",
      schedule: { kind: "weekly", timezone: TIMEZONE, daysOfWeek: [1], hour: 7, minute: 30 },
    });
    expect(edited).toMatchObject({ name: "Resumo", prompt: "Resuma os dados de ontem", nextRunAt: Date.UTC(2026, 0, 12, 10, 30) });

    await scheduler.remove("ws_1", task.id);
    expect((await scheduler.list()).tasks).toHaveLength(0);
    expect(await readdir(join(h.profile, "tasks"))).toEqual([]);
  });

  test("refuses past schedules, child sessions and unknown sessions", async () => {
    const h = await harness();
    const scheduler = h.open();
    h.engine.sessions.set("ses_child", { id: "ses_child", parentID: "ses_task", archived: false });
    await expect(scheduler.create(h.workspace, h.input({ schedule: { kind: "once", timezone: TIMEZONE, at: START - 1 } })))
      .rejects.toMatchObject({ code: "scheduled_task_in_the_past" });
    await expect(scheduler.create(h.workspace, h.input({ sessionId: "ses_child" }))).rejects.toMatchObject({ code: "scheduled_task_child_session" });
    await expect(scheduler.create(h.workspace, h.input({ sessionId: "ses_none" }))).rejects.toMatchObject({ status: 404 });
  });

  test("includes the previous answer when asked to", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ includeLastResult: true }));
    h.engine.reply = () => "Resultado A";
    await scheduler.runNow("ws_1", task.id);
    await h.idle(scheduler, task.id);
    h.clock.now += HOUR;
    await scheduler.runNow("ws_1", task.id);
    await h.idle(scheduler, task.id);
    expect(h.engine.prompts[0]?.text).toBe("Resuma os dados de ontem");
    expect(h.engine.prompts[1]?.text).toStartWith("Resuma os dados de ontem\n");
    expect(h.engine.prompts[1]?.text).toContain("Resultado A");
  });

  test("lists the files the conversation produced", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    h.clock.now = Date.now();
    await writeFile(join(h.root, "alheio.txt"), "salvo pela pessoa");
    await writeFile(join(h.root, "resumo.md"), "# Resumo");
    h.engine.reply = () => "Criei resumo.md com os dados.";
    await scheduler.runNow("ws_1", task.id);
    const { runs } = await h.idle(scheduler, task.id);
    expect(runs[0]).toMatchObject({ status: "succeeded", files: [{ path: join(h.root, "resumo.md"), bytes: 8 }] });
  });
});

describe("scheduled task models", () => {
  test("uses the fallback after three attempts and returns to the main model next time", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ fallbackModel: INSTITUTIONAL }));
    h.engine.reply = ({ model }) => model.providerID === "ollama"
      ? { error: { name: "APIError", data: { message: "Unable to connect. ECONNREFUSED", isRetryable: true } } }
      : "Feito pelo reserva.";
    await scheduler.runNow("ws_1", task.id);
    const { runs } = await h.idle(scheduler, task.id);
    expect(h.engine.prompts.map((prompt) => prompt.model.providerID)).toEqual(["ollama", "ollama", "ollama", "pleiades"]);
    expect(h.sleeps).toEqual([2 * MINUTE, 3 * MINUTE]);
    expect(h.engine.created).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "succeeded", model: INSTITUTIONAL, fallback: { code: "server_unavailable" } });

    h.engine.reply = () => "Ok";
    await scheduler.runNow("ws_1", task.id);
    await h.idle(scheduler, task.id);
    expect(h.engine.prompts.at(-1)?.model).toEqual(LOCAL);
  });

  test.each([
    ["model_removed", (engine: FakeEngine) => { engine.catalog[0]!.models = []; }],
    ["credential_rejected", (engine: FakeEngine) => { engine.catalog[0]!.connected = false; }],
  ] as const)("falls back on %s without sending anything to the main model", async (code, change) => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ fallbackModel: INSTITUTIONAL }));
    change(h.engine);
    await scheduler.runNow("ws_1", task.id);
    const { runs } = await h.idle(scheduler, task.id);
    expect(runs[0]?.fallback?.code).toBe(code);
    expect(h.engine.prompts.map((prompt) => prompt.model)).toEqual([INSTITUTIONAL]);
  });

  test("does not use the fallback for other errors", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ fallbackModel: INSTITUTIONAL }));
    h.engine.reply = () => ({ error: { name: "ContextOverflowError", data: { message: "context too long" } } });
    await scheduler.runNow("ws_1", task.id);
    const { runs, task: view } = await h.idle(scheduler, task.id);
    expect(h.engine.prompts).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "failed", fallback: null });
    expect(view.indicator).toBe("failed");
  });

  test("fails without a fallback when the model is unavailable", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    h.engine.reply = () => ({ error: { name: "APIError", data: { message: "insufficient_quota", statusCode: 429 } } });
    await scheduler.runNow("ws_1", task.id);
    expect((await h.idle(scheduler, task.id)).runs[0]).toMatchObject({ status: "failed", attempts: 3, error: { code: "quota_exhausted" } });
  });

  test("sends nothing to an external model while the policy is unknown or blocks it", async () => {
    const h = await harness();
    const scheduler = h.open();
    const external = h.input({ model: EXTERNAL, confirmExternalModel: true });
    await expect(scheduler.create(h.workspace, external)).rejects.toMatchObject({ code: "scheduled_task_external_blocked" });

    await scheduler.updateSettings({ externalProviderPolicy: "follow" });
    await expect(scheduler.create(h.workspace, h.input({ model: EXTERNAL })))
      .rejects.toMatchObject({ code: "scheduled_task_external_consent_required", details: { target: "model" } });
    const task = await scheduler.create(h.workspace, external);

    await scheduler.updateSettings({ externalProviderPolicy: "block" });
    h.clock.now = NINE;
    await scheduler.tick();
    const { runs, task: view } = await h.idle(scheduler, task.id);
    expect(h.engine.prompts).toHaveLength(0);
    expect(h.engine.created).toHaveLength(0);
    expect(runs[0]).toMatchObject({ status: "blocked", error: { code: "external_blocked" } });
    expect(view.indicator).toBe("attention");
    expect(h.events.map((event) => event.type)).toEqual(["attention"]);
  });

  test("uses an allowed fallback when the policy blocks the main model", async () => {
    const h = await harness();
    const scheduler = h.open();
    await scheduler.updateSettings({ externalProviderPolicy: "allow" });
    const task = await scheduler.create(h.workspace, h.input({ model: EXTERNAL, fallbackModel: LOCAL, confirmExternalModel: true }));
    await scheduler.updateSettings({ externalProviderPolicy: "block" });
    await scheduler.runNow("ws_1", task.id);
    const { runs } = await h.idle(scheduler, task.id);
    expect(h.engine.prompts.map((prompt) => prompt.model)).toEqual([LOCAL]);
    expect(runs[0]).toMatchObject({ status: "succeeded", fallback: { code: "policy_blocked" } });
  });

  test("requires a specific consent for an external fallback", async () => {
    const h = await harness();
    const scheduler = h.open();
    await scheduler.updateSettings({ externalProviderPolicy: "allow" });
    await expect(scheduler.create(h.workspace, h.input({ fallbackModel: EXTERNAL, confirmExternalModel: true })))
      .rejects.toMatchObject({ details: { target: "fallback" } });
    const preview = await scheduler.preview(h.workspace, {
      schedule: h.input().schedule, model: LOCAL, fallbackModel: EXTERNAL, mode: "fully",
    });
    expect(preview).toMatchObject({ requiresModelConsent: false, requiresFallbackConsent: true });
    expect(preview.occurrences).toHaveLength(5);
  });

  test("stops a model that became external after the approval", async () => {
    const h = await harness();
    const scheduler = h.open();
    await scheduler.updateSettings({ externalProviderPolicy: "allow" });
    const task = await scheduler.create(h.workspace, h.input());
    h.engine.catalog[0]!.baseUrl = "https://api.example.com/v1";
    await scheduler.runNow("ws_1", task.id);
    expect((await h.idle(scheduler, task.id)).runs[0]).toMatchObject({ status: "blocked", error: { code: "external_consent_required" } });
    expect(h.engine.prompts).toHaveLength(0);
  });

  test("runs one local model at a time and network models in parallel", async () => {
    const h = await harness();
    const scheduler = h.open();
    const finish: Array<(text: string) => void> = [];
    h.engine.reply = () => ({ wait: new Promise((resolve) => finish.push(resolve)) });
    const start = async (model: ScheduledTaskModel) => {
      const ids: string[] = [];
      for (const sessionId of ["ses_task", "ses_other"]) {
        const task = await scheduler.create(h.workspace, h.input({ sessionId, model }));
        ids.push(task.id);
        await scheduler.runNow("ws_1", task.id);
      }
      await Bun.sleep(40);
      return ids;
    };
    const local = await start(LOCAL);
    expect(h.engine.peak).toBe(1);
    while (finish.length) { finish.shift()!("ok"); await Bun.sleep(40); }
    for (const id of local) { await h.idle(scheduler, id); await scheduler.remove("ws_1", id); }
    expect(h.engine.prompts).toHaveLength(2);
    const remote = await start(INSTITUTIONAL);
    expect(h.engine.peak).toBe(2);
    while (finish.length) finish.shift()!("ok");
    for (const id of remote) await h.idle(scheduler, id);
  });
});

describe("scheduled task policy", () => {
  test("applies the stricter of the approved and the current workspace policy", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    expect(task.policy.operations).toContain("web");
    await writeAutonomyConfig(h.root, { operations: ["read"] });
    h.engine.permissions = [{ id: "per_1", sessionID: "ses_sub", permission: "edit", patterns: [], metadata: { filepath: join(h.root, "a.md") } }];
    h.engine.sessions.set("ses_sub", { id: "ses_sub", parentID: "ses_run_1", archived: false });
    let finish = (_text: string) => {};
    h.engine.reply = () => ({ wait: new Promise((resolve) => { finish = resolve; }) });
    await scheduler.runNow("ws_1", task.id);
    while (h.engine.replies.length === 0) await Bun.sleep(1);
    finish("Não gravei o arquivo.");
    const { runs } = await h.idle(scheduler, task.id);
    expect(h.engine.replies).toEqual([{ id: "per_1", reply: "reject" }]);
    expect(runs[0]).toMatchObject({ status: "succeeded", blockedOperations: [`write: ${join(h.root, "a.md")}`] });
  });

  test("waits for the person in semi mode", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ mode: "semi" }));
    h.engine.permissions = [{ id: "per_1", sessionID: "ses_run_1", permission: "bash", patterns: [], metadata: { command: "rm x" } }];
    let finish = (_text: string) => {};
    h.engine.reply = () => ({ wait: new Promise((resolve) => { finish = resolve; }) });
    await scheduler.runNow("ws_1", task.id);
    while ((await scheduler.detail("ws_1", task.id)).task.indicator !== "attention") await Bun.sleep(1);
    expect(h.engine.replies).toEqual([]);
    h.engine.permissions = [];
    finish("Pronto");
    expect((await h.idle(scheduler, task.id)).runs[0]?.status).toBe("succeeded");
  });

  test("pauses the task when its session was archived", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    h.engine.sessions.get("ses_task")!.archived = true;
    h.clock.now = NINE;
    await scheduler.tick();
    const { task: view, runs } = await h.idle(scheduler, task.id);
    expect(view.state).toBe("paused");
    expect(runs[0]).toMatchObject({ status: "blocked", error: { code: "session_archived" } });
    expect(h.engine.prompts).toHaveLength(0);
  });

  test("intersects directories by containment and never widens types", () => {
    const base = { operations: ["read"], allowedCommands: [], allowQuestions: true };
    expect(restrictPolicy(
      { ...base, allowedDirectories: ["/data", "/other"], artifactTypes: ["any"] },
      { ...base, allowedDirectories: ["/data/reports"], artifactTypes: ["pdf"], allowQuestions: false },
    )).toEqual({ ...base, allowedDirectories: ["/data/reports"], artifactTypes: ["pdf"], allowQuestions: false });
  });

  test("purges old runs but keeps the latest result", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input());
    for (let index = 0; index < 2; index += 1) {
      await scheduler.runNow("ws_1", task.id);
      await h.idle(scheduler, task.id);
      h.clock.now += HOUR / 2;
    }
    await scheduler.pause("ws_1", task.id);
    h.clock.now += 40 * DAY;
    await scheduler.tick();
    expect((await scheduler.detail("ws_1", task.id)).runs).toHaveLength(1);
  });

  test("notifies according to the task and the person's preference", async () => {
    const h = await harness();
    const scheduler = h.open();
    const task = await scheduler.create(h.workspace, h.input({ notifications: "failures" }));
    await scheduler.runNow("ws_1", task.id);
    await h.idle(scheduler, task.id);
    const settings = await scheduler.updateSettings({ locale: "pt-BR" });
    const [event] = h.events;
    expect(event?.type).toBe("finished");
    expect(scheduledTaskNotification(event!, settings)).toBeNull();
    expect(scheduledTaskNotification({ ...event!, type: "failed" }, settings)?.title).toBe("A tarefa falhou");
    expect(scheduledTaskNotification({ ...event!, type: "failed" }, { ...settings, desktopNotifications: "off" })).toBeNull();
    expect((await scheduler.quitSummary()).tasks).toEqual([{ name: task.name, nextRunAt: NINE, running: false }]);
  });
});
