import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { mkdtempOutsideOsTemp } from "./test-workspace-root.js";
import { join, resolve } from "node:path";

import { autonomySessionPolicyPath, defaultAutonomyPolicy } from "./autonomy-policy.js";
import { ExecutionJournal } from "./execution-journal.js";
import {
  OpenCodeExecutionPlanner,
  OpenCodeTaskExecutor,
  runAutonomyTurn,
  type AutonomyEngine,
} from "./execution-runner.js";
import type { ExecutionRecord, ExecutionTaskRecord } from "./execution-types.js";

const roots: string[] = [];

async function workspace() {
  const root = await mkdtempOutsideOsTemp("rocket-execution-runner-");
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

function assistant(text: string, id = "msg_1") {
  return {
    info: { id, role: "assistant", time: { created: 1, completed: 2 } },
    parts: [{ id: `part_${id}`, type: "text", text }],
  };
}

class FakeEngine implements AutonomyEngine {
  readonly prompts: Array<{ sessionId: string; text: string; model?: unknown }> = [];
  private next = 0;
  private readonly messagesById = new Map<string, unknown[]>();
  private readonly statusById = new Map<string, unknown>();
  private readonly onPrompt: (input: { sessionId: string; text: string }) => Promise<string>;

  constructor(onPrompt: (input: { sessionId: string; text: string }) => Promise<string>) {
    this.onPrompt = onPrompt;
  }

  async createSession(): Promise<string> {
    this.next += 1;
    const id = `ses_${this.next}`;
    this.messagesById.set(id, []);
    return id;
  }

  async prompt(input: { sessionId: string; text: string; model?: unknown }): Promise<void> {
    this.prompts.push({ sessionId: input.sessionId, text: input.text, ...(input.model ? { model: input.model } : {}) });
    const text = await this.onPrompt(input);
    const messages = this.messagesById.get(input.sessionId) ?? [];
    messages.push(assistant(text));
    this.messagesById.set(input.sessionId, messages);
    this.statusById.set(input.sessionId, { type: "idle" });
  }

  async status(): Promise<Record<string, unknown>> {
    return Object.fromEntries(this.statusById);
  }

  async messages(sessionId: string): Promise<unknown[]> {
    return this.messagesById.get(sessionId) ?? [];
  }

  async abort(): Promise<void> {}
}

function execution(root: string, overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  const now = Date.now();
  return {
    version: 1,
    id: "exe_runner",
    workspaceId: "ws_test",
    name: "Relatórios",
    prompt: "Gere relatórios",
    mode: "fully",
    status: "running",
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    destination: root,
    operations: ["read", "write"],
    allowedDirectories: [root],
    artifactTypes: ["pdf"],
    onUnauthorized: "block",
    allowQuestions: false,
    allowedCommands: [],
    maxAttempts: 2,
    maxConcurrency: 1,
    skills: [],
    warnings: [],
    tasks: [],
    ...overrides,
  };
}

describe("OpenCode execution runner", () => {
  test("plans tasks and includes workspace skills in the planning prompt", async () => {
    const root = await workspace();
    await mkdir(join(root, ".rocket", "skills", "portal"), { recursive: true });
    await writeFile(join(root, ".rocket", "skills", "portal", "SKILL.md"), "---\nname: portal\ndescription: Relatórios do portal\n---\n");
    const engine = new FakeEngine(async () => JSON.stringify({
      tasks: [{
        id: "task-1",
        title: "Janeiro",
        prompt: "Gere janeiro",
        dependsOn: [],
        expectedArtifacts: [{ path: join(root, "janeiro.pdf"), type: "pdf" }],
      }],
    }));
    const planner = new OpenCodeExecutionPlanner({
      engine,
      workspaceRoot: root,
      pollIntervalMs: 1,
      turnTimeoutMs: 1_000,
      idleTimeoutMs: 1_000,
    });
    const record = execution(root);
    const plan = await planner.plan({
      execution: record,
      signal: new AbortController().signal,
      journal: new ExecutionJournal(root, record.id),
    });
    expect(plan).toHaveLength(1);
    expect(plan[0]?.title).toBe("Janeiro");
    expect(engine.prompts[0]?.text).toContain("Relatórios do portal");
    expect(record.skills.map((skill) => skill.name)).toContain("portal");
  });

  test("falls back to a single task when the planner returns prose", async () => {
    const root = await workspace();
    const engine = new FakeEngine(async () => "Não consegui planejar em JSON.");
    const planner = new OpenCodeExecutionPlanner({
      engine,
      workspaceRoot: root,
      pollIntervalMs: 1,
      turnTimeoutMs: 1_000,
      idleTimeoutMs: 1_000,
    });
    const record = execution(root);
    const plan = await planner.plan({
      execution: record,
      signal: new AbortController().signal,
      journal: new ExecutionJournal(root, record.id),
    });
    expect(plan).toHaveLength(1);
    expect(plan[0]?.id).toBe("task-1");
    expect(record.warnings.length).toBeGreaterThan(0);
  });

  test("writes and removes the per-session policy around a task", async () => {
    const root = await workspace();
    const artifactPath = join(root, "janeiro.pdf");
    let policySeen = false;
    const engine = new FakeEngine(async ({ sessionId }) => {
      policySeen = Boolean(await readFile(autonomySessionPolicyPath(root, sessionId), "utf8"));
      await writeFile(artifactPath, `%PDF-1.4\n${"x".repeat(700)}\n%%EOF`, "latin1");
      return "Concluído. Arquivo criado.";
    });
    const executor = new OpenCodeTaskExecutor({
      engine,
      workspaceRoot: root,
      pollIntervalMs: 1,
      turnTimeoutMs: 1_000,
      idleTimeoutMs: 1_000,
    });
    const record = execution(root);
    const task: ExecutionTaskRecord = {
      id: "task-1",
      title: "Janeiro",
      prompt: "Gere janeiro",
      dependsOn: [],
      expectedArtifacts: [{ path: artifactPath, type: "pdf" }],
      status: "running",
      attempts: 1,
      startedAt: Date.now() - 1_000,
      warnings: [],
      artifacts: [],
    };
    const result = await executor.execute({
      execution: record,
      task,
      signal: new AbortController().signal,
      journal: new ExecutionJournal(root, record.id),
    });
    expect(policySeen).toBe(true);
    expect(result.artifacts?.map((artifact) => artifact.path)).toContain(artifactPath);
    expect(await readFile(autonomySessionPolicyPath(root, result.sessionId!), "utf8").catch(() => null)).toBeNull();
  });

  test("surfaces an unauthorized-operation report as blocked", async () => {
    const root = await workspace();
    const engine = new FakeEngine(async () => "A operação foi negada: permission denied.");
    const executor = new OpenCodeTaskExecutor({
      engine,
      workspaceRoot: root,
      pollIntervalMs: 1,
      turnTimeoutMs: 1_000,
      idleTimeoutMs: 1_000,
    });
    const record = execution(root);
    const task: ExecutionTaskRecord = {
      id: "task-1",
      title: "Bloqueada",
      prompt: "Tente",
      dependsOn: [],
      expectedArtifacts: [],
      status: "running",
      attempts: 1,
      startedAt: Date.now(),
      warnings: [],
      artifacts: [],
    };
    await expect(executor.execute({
      execution: record,
      task,
      signal: new AbortController().signal,
      journal: new ExecutionJournal(root, record.id),
    })).rejects.toThrow(/não autorizada|permission/i);
  });

  test("forwards the selected model to the planner and to the task", async () => {
    const root = await workspace();
    const model = { providerID: "ollama", modelID: "qwen3", variant: "high" };
    const engine = new FakeEngine(async () => "Concluído.");
    const record = execution(root, { model });
    const signal = new AbortController().signal;
    const journal = new ExecutionJournal(root, record.id);
    const options = { engine, workspaceRoot: root, pollIntervalMs: 1, turnTimeoutMs: 1_000, idleTimeoutMs: 1_000 };
    const [planned] = await new OpenCodeExecutionPlanner(options).plan({ execution: record, signal, journal });
    await new OpenCodeTaskExecutor(options).execute({
      execution: record,
      task: {
        id: "task-1",
        title: planned!.title,
        prompt: planned!.prompt,
        dependsOn: [],
        expectedArtifacts: [],
        status: "running",
        attempts: 1,
        startedAt: Date.now(),
        warnings: [],
        artifacts: [],
      },
      signal,
      journal,
    });
    expect(engine.prompts.map((prompt) => prompt.model)).toEqual([model, model]);
  });

  test("gives up on a provider the engine keeps retrying", async () => {
    let aborted = false;
    const engine: AutonomyEngine = {
      createSession: async () => "ses_retry",
      prompt: async () => undefined,
      status: async () => ({ ses_retry: { type: "retry", attempt: 4, message: "Usage limit reached", next: 1 } }),
      messages: async () => [],
      abort: async () => { aborted = true; },
    };
    const turn = await runAutonomyTurn(engine, {
      sessionId: "ses_retry",
      text: "Olá",
      signal: new AbortController().signal,
      pollIntervalMs: 1,
      retryTimeoutMs: 20,
    });
    expect(aborted).toBe(true);
    expect(turn.errorDetail).toMatchObject({ name: "ProviderRetryTimeout", message: "Usage limit reached" });
  });

  test("policy for a task keeps the engine deny untouched", () => {
    const root = resolve("/tmp/rocket-runner-policy");
    const policy = defaultAutonomyPolicy("fully", root, {
      executionId: "exe_runner",
      taskId: "task-1",
    });
    expect(policy.onUnauthorized).toBe("block");
    expect(policy.allowedDirectories).toContain(root);
  });
});
