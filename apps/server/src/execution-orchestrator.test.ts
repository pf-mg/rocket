import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ExecutionJournal, ExecutionStore } from "./execution-journal.js";
import { AutonomyModeError, ExecutionOrchestrator } from "./execution-orchestrator.js";
import type {
  ExecutionPlanner,
  ExecutionRecord,
  ExecutionRunnerContext,
  ExecutionTaskExecutor,
} from "./execution-types.js";

const roots: string[] = [];

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "rocket-orchestrator-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

const planner = (tasks: Array<{ id: string; title: string; prompt: string; dependsOn?: string[] }>): ExecutionPlanner => ({
  async plan() {
    return tasks.map((task) => ({
      ...task,
      expectedArtifacts: [{ directory: thisRoot!, type: "csv" }],
    }));
  },
});

let thisRoot: string | null = null;

function executor(
  run: (context: ExecutionRunnerContext & { task: { id: string } }) => Promise<{
    artifacts?: Array<{ path: string }>;
    warnings?: string[];
  }>,
): ExecutionTaskExecutor {
  return {
    async execute(context) {
      return await run(context);
    },
  };
}

async function makeOrchestrator(
  root: string,
  plannerImpl: ExecutionPlanner,
  executorImpl: ExecutionTaskExecutor,
  overrides: { maxAttempts?: number; maxConcurrency?: number } = {},
) {
  thisRoot = root;
  return new ExecutionOrchestrator({
    workspaceRoot: root,
    workspaceId: "ws_test",
    planner: plannerImpl,
    executor: executorImpl,
  });
}

async function createExecution(
  orchestrator: ExecutionOrchestrator,
  root: string,
  overrides: Record<string, unknown> = {},
) {
  return await orchestrator.create({
    workspaceId: "ws_test",
    name: "Relatórios 2026",
    prompt: "Gere os relatórios mensais",
    mode: "fully",
    destination: root,
    allowedDirectories: [root],
    artifactTypes: ["csv"],
    operations: ["read", "write"],
    maxAttempts: 1,
    maxConcurrency: 1,
    ...overrides,
  });
}

describe("execution orchestrator", () => {
  test("rejects supervised mode as an autonomous execution", async () => {
    const root = await workspace();
    const orchestrator = await makeOrchestrator(root, planner([]), executor(async () => ({})));
    await expect(createExecution(orchestrator, root, { mode: "supervised" })).rejects.toBeInstanceOf(AutonomyModeError);
  });

  test("runs a batch and validates artifacts", async () => {
    const root = await workspace();
    const orchestrator = await makeOrchestrator(
      root,
      planner([{ id: "task-1", title: "Janeiro", prompt: "Gere janeiro" }]),
      executor(async ({ task }) => {
        const path = join(root, `${task.id}.csv`);
        await writeFile(path, "periodo,total\n2026-01,10\n", "utf8");
        return { artifacts: [{ path }] };
      }),
    );
    const execution = await createExecution(orchestrator, root);
    const result = await orchestrator.start(execution.id);
    expect(result.status).toBe("completed");
    expect(result.tasks[0]?.status).toBe("completed");
    expect(result.tasks[0]?.artifacts[0]?.status).toBe("validated");
    const journal = await orchestrator.journal(execution.id);
    expect(journal.some((entry) => entry.type === "execution.planned")).toBe(true);
    expect(journal.some((entry) => entry.type === "task.completed")).toBe(true);
    expect(journal.some((entry) => entry.type === "artifact.validated")).toBe(true);
  });

  test("isolates an independent failure and blocks dependents", async () => {
    const root = await workspace();
    const orchestrator = await makeOrchestrator(
      root,
      planner([
        { id: "task-1", title: "Falha", prompt: "falhe" },
        { id: "task-2", title: "Dependente", prompt: "dependa", dependsOn: ["task-1"] },
        { id: "task-3", title: "Independente", prompt: "siga" },
      ]),
      executor(async ({ task }) => {
        if (task.id === "task-1") throw new Error("boom");
        const path = join(root, `${task.id}.csv`);
        await writeFile(path, "periodo,total\n2026-03,30\n", "utf8");
        return { artifacts: [{ path }] };
      }),
    );
    const execution = await createExecution(orchestrator, root, { maxConcurrency: 1 });
    const result = await orchestrator.start(execution.id);
    expect(result.status).toBe("completed_with_warnings");
    expect(result.tasks.find((task) => task.id === "task-1")?.status).toBe("failed");
    expect(result.tasks.find((task) => task.id === "task-2")?.status).toBe("blocked");
    expect(result.tasks.find((task) => task.id === "task-3")?.status).toBe("completed");
  });

  test("retries a failed task within the configured limit", async () => {
    const root = await workspace();
    let attempts = 0;
    const orchestrator = await makeOrchestrator(
      root,
      planner([{ id: "task-1", title: "Relatório", prompt: "gere" }]),
      executor(async ({ task }) => {
        attempts += 1;
        if (attempts === 1) throw new Error("transient failure");
        const path = join(root, `${task.id}.csv`);
        await writeFile(path, "periodo,total\n2026-04,40\n", "utf8");
        return { artifacts: [{ path }] };
      }),
    );
    const execution = await createExecution(orchestrator, root, { maxAttempts: 2 });
    const result = await orchestrator.start(execution.id);
    expect(result.status).toBe("completed");
    expect(result.tasks[0]?.attempts).toBe(2);
  });

  test("resumes a failed execution", async () => {
    const root = await workspace();
    let fail = true;
    const orchestrator = await makeOrchestrator(
      root,
      planner([{ id: "task-1", title: "Relatório", prompt: "gere" }]),
      executor(async ({ task }) => {
        if (fail) throw new Error("temporary");
        const path = join(root, `${task.id}.csv`);
        await writeFile(path, "periodo,total\n2026-05,50\n", "utf8");
        return { artifacts: [{ path }] };
      }),
    );
    const execution = await createExecution(orchestrator, root, { maxAttempts: 1 });
    const first = await orchestrator.start(execution.id);
    expect(first.status).toBe("failed");
    fail = false;
    const resumed = await orchestrator.resume(execution.id);
    expect(resumed.status).toBe("completed");
    expect(resumed.resumedAt).toBeDefined();
  });

  test("cancels a running execution", async () => {
    const root = await workspace();
    const orchestrator = await makeOrchestrator(
      root,
      planner([{ id: "task-1", title: "Longa", prompt: "demore" }]),
      executor(async ({ signal }) => {
        await new Promise((_, reject) => {
          if (signal.aborted) reject(new Error("aborted"));
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
        return {};
      }),
    );
    const execution = await createExecution(orchestrator, root);
    const running = orchestrator.start(execution.id);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await orchestrator.cancel(execution.id);
    const result = await running;
    expect(result.status).toBe("cancelled");
    expect(result.tasks[0]?.status).toBe("cancelled");
  });

  test("marks an interrupted execution as paused on read", async () => {
    const root = await workspace();
    const store = new ExecutionStore(root);
    const record: ExecutionRecord = {
      version: 1,
      id: "exe_interrupted",
      workspaceId: "ws_test",
      name: "Interrompida",
      prompt: "teste",
      mode: "fully",
      status: "running",
      createdAt: Date.now() - 10_000,
      updatedAt: Date.now() - 10_000,
      startedAt: Date.now() - 9_000,
      operations: ["read", "write"],
      allowedDirectories: [root],
      artifactTypes: ["csv"],
      onUnauthorized: "block",
      allowQuestions: false,
      allowedCommands: [],
      maxAttempts: 1,
      maxConcurrency: 1,
      skills: [],
      warnings: [],
      tasks: [{
        id: "task-1",
        title: "Pendente",
        prompt: "gere",
        dependsOn: [],
        expectedArtifacts: [],
        status: "running",
        attempts: 1,
        warnings: [],
        artifacts: [],
      }],
    };
    await store.write(record);
    const orchestrator = await makeOrchestrator(root, planner([]), executor(async () => ({})));
    const recovered = await orchestrator.get(record.id);
    expect(recovered?.status).toBe("paused");
    expect(recovered?.interrupted).toBe(true);
    expect(recovered?.tasks[0]?.status).toBe("pending");
    const journal = await new ExecutionJournal(root, record.id).read();
    expect(journal.some((entry) => entry.type === "execution.interrupted")).toBe(true);
  });

  test("runs independent tasks in parallel when configured", async () => {
    const root = await workspace();
    let running = 0;
    let peak = 0;
    const orchestrator = await makeOrchestrator(
      root,
      planner([
        { id: "task-1", title: "A", prompt: "a" },
        { id: "task-2", title: "B", prompt: "b" },
      ]),
      executor(async ({ task }) => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 20));
        running -= 1;
        const path = join(root, `${task.id}.csv`);
        await writeFile(path, "periodo,total\n2026-06,60\n", "utf8");
        return { artifacts: [{ path }] };
      }),
    );
    const execution = await createExecution(orchestrator, root, { maxConcurrency: 2 });
    const result = await orchestrator.start(execution.id);
    expect(result.status).toBe("completed");
    expect(peak).toBe(2);
  });

  test("registers denied permissions as warnings without losing the artifact", async () => {
    const root = await workspace();
    const orchestrator = await makeOrchestrator(
      root,
      planner([{ id: "task-1", title: "Relatório", prompt: "gere" }]),
      executor(async ({ task, journal }) => {
        const path = join(root, `${task.id}.csv`);
        await writeFile(path, "periodo,total\n2026-07,70\n", "utf8");
        await journal.append("permission.decision", {
          decision: "deny",
          operation: "write",
          reason: "target outside allowed directories",
        }, task.id);
        return { artifacts: [{ path }] };
      }),
    );
    const execution = await createExecution(orchestrator, root);
    const result = await orchestrator.start(execution.id);
    expect(result.status).toBe("completed_with_warnings");
    expect(result.tasks[0]?.status).toBe("completed_with_warnings");
    expect(result.tasks[0]?.warnings.join(" ")).toContain("não autorizadas");
  });
});

describe("execution journal persistence", () => {
  test("redacts sensitive values and keeps entries queryable", async () => {
    const root = await workspace();
    const journal = new ExecutionJournal(root, "exe_journal");
    await journal.append("test", {
      token: "secret-value",
      authorization: "Bearer abc",
      message: "ok",
      nested: { password: "123", keep: "visible" },
    });
    const entries = await journal.read();
    expect(entries).toHaveLength(1);
    const raw = await readFile(journal.path, "utf8");
    expect(raw).not.toContain("secret-value");
    expect(raw).not.toContain("Bearer abc");
    expect(entries[0]?.data).toMatchObject({
      token: "[redacted]",
      message: "ok",
      nested: { password: "[redacted]", keep: "visible" },
    });
  });
});
