/** @jsxImportSource react */
import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScheduledTaskRun, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { setLocale } from "../src/i18n";
import {
  isScheduledRunSession,
  noteCreatedSession,
  useScheduledTasksStore,
} from "../src/react-app/domains/scheduled-tasks/scheduled-tasks-store";
import { RunCard } from "../src/react-app/domains/scheduled-tasks/session-task";
import { TaskClock } from "../src/react-app/domains/scheduled-tasks/task-clock";
import { sessionClock } from "../src/react-app/domains/scheduled-tasks/task-indicator";
import {
  defaultScheduleForm,
  formToSchedule,
  pendingKey,
  postponeTonight,
  scheduleToForm,
  taskNameFromPrompt,
  tasksAwaitingDecision,
} from "../src/react-app/domains/scheduled-tasks/task-schedule";
import { isGeneratedSessionTitle } from "../src/app/lib/session-title";
import { nextPollDelay, trackDueTime } from "../src/react-app/domains/scheduled-tasks/task-polling";
import { sessionTitleAfterSave, taskSessionTitle } from "../src/react-app/domains/scheduled-tasks/task-session-title";
import { loadRelatedRouteSessions, type RouteSession } from "../src/react-app/shell/route-workspaces";
import { expandComposerTokens } from "../src/react-app/domains/session/surface/composer/expand-composer-tokens";

const NOW = new Date(2027, 0, 5, 10, 0).getTime();

function run(change: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun {
  return {
    id: "run_1", taskId: "task_1", trigger: "scheduled", scheduledFor: NOW, status: "succeeded",
    createdAt: NOW, startedAt: NOW, finishedAt: NOW + 90_000, sessionId: "ses_run", executionId: "exec_1",
    model: { providerID: "ollama", modelID: "qwen3" }, fallback: null, attempts: 1, summary: "Resumo pronto.",
    files: [], blockedOperations: [], warnings: [], error: null, seen: false, ...change,
  };
}

function task(change: Partial<ScheduledTaskView> = {}): ScheduledTaskView {
  return {
    id: "task_1", workspaceId: "ws_1", workspaceName: "Demo", sessionId: "ses_task", name: "Resumo diário", prompt: "Resuma",
    schedule: { kind: "daily", timezone: "America/Sao_Paulo", hour: 9, minute: 0 },
    model: { providerID: "ollama", modelID: "qwen3" }, fallbackModel: null, mode: "fully",
    policy: { operations: [], allowedDirectories: [], artifactTypes: [], allowedCommands: [], allowQuestions: false },
    includeLastResult: false, notifications: "all", runLateWithoutAsking: false, usesBrowser: false, externalConsent: [],
    state: "active", createdAt: NOW, updatedAt: NOW, pending: null, attention: null,
    nextRunAt: NOW, indicator: "scheduled", activeRun: null, lastRun: null, lastDurationMs: null, ...change,
  };
}

const pending = (scheduledFor: number, postponedUntil: number | null = null) =>
  ({ kind: "missed" as const, scheduledFor, missedCount: 1, runId: null, postponedUntil, createdAt: NOW });

afterEach(() => useScheduledTasksStore.setState({ tasks: [] }));

describe("schedule form", () => {
  test("round-trips every kind of schedule", () => {
    for (const schedule of [
      { kind: "once" as const, timezone: "America/Sao_Paulo", at: NOW },
      { kind: "daily" as const, timezone: "Asia/Tokyo", hour: 9, minute: 5 },
      { kind: "weekly" as const, timezone: "America/Sao_Paulo", daysOfWeek: [1, 3], hour: 18, minute: 30 },
    ]) expect(formToSchedule(scheduleToForm(schedule, NOW))).toEqual(schedule);
  });

  test("rejects a week without days, an empty time and an empty date", () => {
    const form = defaultScheduleForm(NOW);
    expect(formToSchedule({ ...form, kind: "weekly", daysOfWeek: [] })).toBeNull();
    expect(formToSchedule({ ...form, time: "" })).toBeNull();
    expect(formToSchedule({ ...form, kind: "once", at: "" })).toBeNull();
  });

  test("offers tonight only while it is ahead", () => {
    expect(postponeTonight(NOW)).toBe(new Date(2027, 0, 5, 20, 0).getTime());
    expect(postponeTonight(new Date(2027, 0, 5, 19, 45).getTime())).toBeNull();
  });

  test("names the task after the first line of the prompt", () => {
    expect(taskNameFromPrompt("\n  Leia a pasta  \nE resuma")).toBe("Leia a pasta");
    expect(taskNameFromPrompt("a".repeat(90))).toHaveLength(60);
  });
});

describe("noticing a run", () => {
  /** Reads like the interface does and returns when the loader appears and leaves. */
  function follow(startedAt: number, finishedAt: number, nextRunAt: number | null) {
    let now = 0;
    let dueAt: number | null = null;
    let shownAt: number | null = null;
    while (now < 60_000) {
      const tasks = [task({
        activeRun: now >= startedAt && now < finishedAt ? run({ status: "running" }) : null,
        nextRunAt: nextRunAt !== null && now < nextRunAt ? nextRunAt : null,
      })];
      if (tasks[0]!.activeRun) shownAt ??= now;
      else if (shownAt !== null) return { shownAt, hiddenAt: now };
      dueAt = trackDueTime(tasks, dueAt, now);
      now += nextPollDelay({ connected: true, tasks, dueAt, now });
    }
    return null;
  }

  test("a run shorter than the idle interval shows from its start to its end", () => {
    for (let due = 8_100; due < 16_100; due += 500) {
      for (const duration of [2_000, 7_451]) {
        const shown = follow(due + 50, due + 50 + duration, due);
        expect(shown).not.toBeNull();
        expect(shown!.shownAt - due).toBeLessThanOrEqual(1_000);
        expect(shown!.hiddenAt - (due + 50 + duration)).toBeLessThanOrEqual(1_000);
      }
    }
  });

  test("a run that starts late is still noticed", () => {
    const shown = follow(24_000, 26_500, 10_000);
    expect(shown?.shownAt).toBeLessThanOrEqual(25_000);
  });

  test("does not keep a fast pace with nothing due", () => {
    expect(nextPollDelay({ connected: true, tasks: [task({ nextRunAt: null })], dueAt: null, now: 0 })).toBe(8_000);
    expect(nextPollDelay({ connected: true, tasks: [], dueAt: 0, now: 60_000 })).toBe(8_000);
  });
});

describe("name of the task's session", () => {
  const byDefault = "New session - 2026-12-27T01:30:00.000Z";

  test("says it is a task, once", () => {
    expect(taskSessionTitle("Resumo do dia", "pt-BR")).toBe("Tarefa: Resumo do dia");
    expect(taskSessionTitle("Daily summary", "en")).toBe("Task: Daily summary");
    for (const name of ["Tarefa diária", "tarefa: notas", "TAREFA", "Tarefas da semana"]) {
      expect(taskSessionTitle(name, "pt-BR")).toBe(name);
    }
    expect(taskSessionTitle("Tasks of the week", "en")).toBe("Tasks of the week");
    expect(taskSessionTitle("Tarefazinha", "pt-BR")).toBe("Tarefa: Tarefazinha");
    expect(taskSessionTitle("Taskforce", "en")).toBe("Task: Taskforce");
    expect(taskSessionTitle("Custo de $& e $1", "pt-BR")).toBe("Tarefa: Custo de $& e $1");
  });

  test("replaces only the default name when the task is created", () => {
    const expected = taskSessionTitle("Resumo");
    expect(sessionTitleAfterSave({ current: byDefault, taskName: "Resumo" })).toBe(expected);
    expect(sessionTitleAfterSave({ current: "", taskName: "Resumo" })).toBe(expected);
    for (const current of ["Minha pesquisa", "New session - ideias"]) {
      expect(sessionTitleAfterSave({ current, taskName: "Resumo" })).toBeNull();
    }
  });

  test("follows a renamed task only while the session keeps the name it gave", () => {
    const rename = (current: string, taskName = "Notas") =>
      sessionTitleAfterSave({ current, taskName, previousTaskName: "Resumo" });
    expect(rename("Tarefa: Resumo")).toBe(taskSessionTitle("Notas"));
    expect(rename("Task: Resumo")).toBe(taskSessionTitle("Notas"));
    for (const current of ["Resumo", "Minha pesquisa", byDefault]) expect(rename(current)).toBeNull();
    expect(rename("Tarefa: Resumo", "Resumo")).toBeNull();
  });

  test("the engine does not take the name for one it should generate", () => {
    expect(isGeneratedSessionTitle(taskSessionTitle("Resumo"))).toBe(false);
  });
});

describe("late tasks", () => {
  test("lists what waits for a decision, oldest first", () => {
    const tasks = [
      task({ id: "b", pending: pending(NOW - 1) }),
      task({ id: "a", pending: pending(NOW - 9) }),
      task({ id: "postponed", pending: pending(NOW - 5, NOW + 60_000) }),
      task({ id: "running", pending: pending(NOW - 5), activeRun: run({ status: "running" }) }),
      task({ id: "fine" }),
    ];
    expect(tasksAwaitingDecision(tasks).map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  test("a new missed time is a new question", () => {
    expect(pendingKey(task({ pending: pending(1) }))).not.toBe(pendingKey(task({ pending: pending(2) })));
  });
});

describe("session clock", () => {
  const quiet = { needsAttention: false, unread: false };

  test("follows the task and says so", () => {
    expect(sessionClock(null, { needsAttention: true, unread: true })).toBeNull();
    // A one-time task that finished and was read has no clock left.
    expect(sessionClock(task({ indicator: null }), quiet)).toBeNull();
    for (const indicator of ["scheduled", "running", "result", "attention", "failed", "paused"] as const) {
      const clock = sessionClock(task({ indicator }), quiet);
      expect(clock?.indicator).toBe(indicator);
      const html = renderToStaticMarkup(<TaskClock {...clock!} />);
      expect(html).toContain(`data-task-clock="${indicator}"`);
      expect(html).toContain(`aria-label="${clock!.label}"`);
    }
  });

  test("carries the conversation's own state, since it replaces the dot", () => {
    expect(sessionClock(task(), { needsAttention: true, unread: true })?.indicator).toBe("attention");
    expect(sessionClock(task(), { needsAttention: false, unread: true })?.indicator).toBe("result");
    expect(sessionClock(task({ indicator: "failed" }), { needsAttention: false, unread: true })?.indicator).toBe("failed");
  });
});

describe("run card", () => {
  test("shows status, model, duration, files and why the fallback was used", () => {
    setLocale("pt-BR");
    const html = renderToStaticMarkup(
      <RunCard
        run={run({
          fallback: { code: "server_unavailable", message: "ECONNREFUSED", at: NOW },
          files: [{ path: "saida/relatorio.docx", bytes: 10 }],
          blockedOperations: ["shell: rm"],
        })}
        onOpenRun={() => {}}
      />,
    );
    for (const text of ["Concluída", "ollama/qwen3", "2 min", "Resumo pronto.", "relatorio.docx", "O provedor do modelo não respondeu.", "Operações bloqueadas: 1", "Abrir conversa"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("ECONNREFUSED");
  });
});

describe("conversations of runs", () => {
  test("are recognized with their sub-agents, and other children are not", () => {
    useScheduledTasksStore.setState({ tasks: [task()] });
    noteCreatedSession({ id: "ses_new_run", parentID: "ses_task", title: "Resumo diário · 05/01 09:00" });
    noteCreatedSession({ id: "ses_sub", parentID: "ses_new_run", title: "Explore" });
    noteCreatedSession({ id: "ses_chat_sub", parentID: "ses_task", title: "Explore" });
    expect(["ses_new_run", "ses_sub", "ses_chat_sub", "ses_task"].map(isScheduledRunSession)).toEqual([true, true, false, false]);
  });
});

describe("relatives of the open session", () => {
  const session = (id: string, parentID?: string, updated = NOW) => ({ id, parentID, time: { created: 0, updated } }) as RouteSession;
  const all = [session("root"), session("child", "root"), session("grandchild", "child"), session("old", "root", NOW - 48 * 3_600_000)];
  const load = {
    get: async (id: string) => all.find((entry) => entry.id === id)!,
    children: async (id: string) => all.filter((entry) => entry.parentID === id),
  };
  const ids = async (id: string) => (await loadRelatedRouteSessions({} as never, id, load, NOW)).map((entry) => entry.id).sort();

  test("brings the parents of a child and the recent descendants of a root", async () => {
    expect(await ids("grandchild")).toEqual(["child", "root"]);
    expect(await ids("root")).toEqual(["child", "grandchild"]);
  });

  test("keeps what it could read when part of it fails", async () => {
    const related = await loadRelatedRouteSessions({} as never, "child", { ...load, children: async () => { throw new Error("offline"); } }, NOW);
    expect(related.map((entry) => entry.id)).toEqual(["root"]);
  });
});

test("expands composer tokens into the text a task sends", () => {
  expect(expandComposerTokens("Use [skill resumo] aqui[attachment att-1]")).toBe('Use the "resumo" skill aqui');
});
