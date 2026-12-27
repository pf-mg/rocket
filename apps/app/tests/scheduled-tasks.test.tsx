/** @jsxImportSource react */
import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScheduledTaskBatchItem, ScheduledTaskBatchRun, ScheduledTaskRun, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { setLocale } from "../src/i18n";
import { applyPromptVariables, isBatchFileVariable, parsePromptVariables } from "../src/react-app/domains/prompts/prompt-library";
import { BatchCard } from "../src/react-app/domains/scheduled-tasks/batch-card";
import { batchToForm, initialPacks, pickerFolder, taskPacks, formToBatch } from "../src/react-app/domains/scheduled-tasks/batch-form";
import { PackRequests } from "../src/react-app/domains/scheduled-tasks/pack-requests";
import { packRequests } from "../src/app/lib/permission-packs";
import { PermissionNotice } from "../src/components/chat/permission-notice";
import { matchesFilter, mergeBatchItems } from "../src/react-app/domains/scheduled-tasks/batch-items";
import {
  isBatchItemSession,
  isScheduledRunSession,
  noteCreatedSession,
  useScheduledTasksStore,
} from "../src/react-app/domains/scheduled-tasks/scheduled-tasks-store";
import { keepsOldWebAccess, RunCard, SessionTaskStrip } from "../src/react-app/domains/scheduled-tasks/session-task";
import { deniedCount, describeDenied, describeIssue, describePolicyDelta, resultWarnings } from "../src/react-app/domains/scheduled-tasks/task-format";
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
import { permissionWait } from "../src/react-app/domains/session/sync/use-session-interactions";
import { loadRelatedRouteSessions, type RouteSession } from "../src/react-app/shell/route-workspaces";
import { expandComposerTokens } from "../src/react-app/domains/session/surface/composer/expand-composer-tokens";

const NOW = new Date(2027, 0, 5, 10, 0).getTime();

function run(change: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun {
  return {
    id: "run_1", taskId: "task_1", trigger: "scheduled", scheduledFor: NOW, status: "succeeded",
    createdAt: NOW, startedAt: NOW, finishedAt: NOW + 90_000, sessionId: "ses_run", executionId: "exec_1",
    model: { providerID: "ollama", modelID: "qwen3" }, fallback: null, attempts: 1, summary: "Resumo pronto.",
    files: [], blockedOperations: [], warnings: [], error: null, seen: false, batch: null, ...change,
  };
}

function task(change: Partial<ScheduledTaskView> = {}): ScheduledTaskView {
  return {
    id: "task_1", workspaceId: "ws_1", workspaceName: "Demo", sessionId: "ses_task", name: "Resumo diário", prompt: "Resuma",
    schedule: { kind: "daily", timezone: "America/Sao_Paulo", hour: 9, minute: 0 },
    model: { providerID: "ollama", modelID: "qwen3" }, fallbackModel: null, mode: "fully",
    policy: { operations: [], allowedDirectories: [], artifactTypes: [], allowedCommands: [], allowQuestions: false },
    includeLastResult: false, notifications: "all", runLateWithoutAsking: false, usesBrowser: false, externalConsent: [],
    batch: null, state: "active", createdAt: NOW, updatedAt: NOW, pending: null, attention: null,
    policyChange: null, nextRunAt: NOW, indicator: "scheduled", activeRun: null, lastRun: null, lastDurationMs: null, ...change,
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
    for (const text of ["Concluída", "ollama/qwen3", "2 min", "Resumo pronto.", "relatorio.docx", "O provedor do modelo não respondeu.", "1 ação negada", "Comando não autorizado: rm", "Abrir conversa"]) {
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

function batchRun(change: Partial<ScheduledTaskBatchRun> = {}): ScheduledTaskBatchRun {
  return {
    total: 1000, done: 300, failed: 10, blocked: 2, running: 4, remaining: 684, test: false, found: 1000,
    outputDirectory: "/tmp/Resultados/1", csvPath: null, model: null, averageMs: null, estimateMs: null, pause: null,
    moved: 0, returned: 0, ...change,
  };
}

describe("batches", () => {
  test("the move is on by default only when the folder is read again", () => {
    const form = { ...batchToForm(null), target: "files" as const, folder: "/tmp/entrada" };
    expect(formToBatch(form, true)?.moveProcessed).toBe(true);
    expect(formToBatch(form, false)).toMatchObject({ moveProcessed: false, editOriginals: false, output: "answer" });
    expect(formToBatch({ ...form, moveProcessed: false }, true)?.moveProcessed).toBe(false);
    expect(formToBatch({ ...form, folder: " " }, false)).toBeNull();
    expect(formToBatch({ ...form, target: "prompt" }, false)).toBeNull();
  });

  test("the clock tells how many files are ready", () => {
    setLocale("pt-BR");
    const quiet = { needsAttention: false, unread: false };
    const running = task({ indicator: "running", activeRun: run({ status: "running", batch: batchRun() }) });
    expect(sessionClock(running, quiet)?.label).toBe("312 de 1.000 arquivos");
    const paused = task({ indicator: "attention", activeRun: run({ status: "paused", batch: batchRun() }) });
    expect(sessionClock(paused, quiet)?.label).toEndWith("312 de 1.000 arquivos");
  });

  test("a paused batch waits for the person and does not keep a fast pace", () => {
    const paused = task({ pending: pending(NOW), nextRunAt: null, activeRun: run({ status: "paused", batch: batchRun() }) });
    expect(tasksAwaitingDecision([paused])).toHaveLength(1);
    expect(nextPollDelay({ connected: true, tasks: [paused], dueAt: null, now: NOW })).toBeGreaterThan(1_000);
  });

  test("the card offers what fits the state", () => {
    setLocale("pt-BR");
    const card = (status: ScheduledTaskRun["status"], batch: Partial<ScheduledTaskBatchRun>, active = true) => {
      const current = run({ status, batch: batchRun(batch) });
      return renderToStaticMarkup(<BatchCard task={task({ activeRun: active ? current : null })} run={current} defaultOpen={false} />);
    };
    const running = card("running", {});
    expect(running).toContain('aria-valuenow="312"');
    expect(running).toContain("Pausar lote");
    expect(running).not.toContain("Repetir só");
    const paused = card("paused", {});
    for (const text of ["Continuar", "Cancelar lote"]) expect(paused).toContain(text);
    const finished = card("warnings", { done: 990, remaining: 0, running: 0, failed: 8, moved: 990 }, false);
    for (const text of ["Repetir só os que falharam (10)", "Devolver à pasta de entrada (990)"]) expect(finished).toContain(text);
    expect(finished).not.toContain("Continuar");
  });

  test("news replace only the files that changed", () => {
    const item = (index: number, status: ScheduledTaskBatchItem["status"]) => ({ index, status }) as ScheduledTaskBatchItem;
    const items = [item(0, "done"), item(1, "running"), item(2, "pending")];
    const next = mergeBatchItems(items, [item(1, "failed")]);
    expect(next[0]).toBe(items[0]!);
    expect(next.map((entry) => entry.status)).toEqual(["done", "failed", "pending"]);
    expect(mergeBatchItems(items, [])).toBe(items);
    expect(items.filter((entry) => matchesFilter(entry, "remaining")).map((entry) => entry.index)).toEqual([1, 2]);
  });

  test("the conversation of each file is a run's, even before the task is known", () => {
    useScheduledTasksStore.setState({ tasks: [] });
    noteCreatedSession({ id: "ses_item", parentID: "ses_task", title: "Resumo diário · nota.txt" });
    expect(isScheduledRunSession("ses_item")).toBe(false);
    useScheduledTasksStore.setState({ tasks: [task()] });
    expect(isScheduledRunSession("ses_item")).toBe(true);
  });

  test("only the files of a batch are left out of what the app follows", () => {
    const batch = { source: { kind: "folder", path: "/tmp/entrada", extensions: [], recursive: false } } as unknown as ScheduledTaskView["batch"];
    useScheduledTasksStore.setState({ tasks: [task({ id: "task_2", sessionId: "ses_batch", batch }), task()] });
    noteCreatedSession({ id: "ses_file", parentID: "ses_batch", title: "Resumo diário · a.txt" });
    noteCreatedSession({ id: "ses_chat_child", parentID: "ses_batch", title: "Explore" });
    noteCreatedSession({ id: "ses_plain_run", parentID: "ses_task", title: "Resumo diário · 05/01 09:00" });
    expect(["ses_file", "ses_chat_child", "ses_plain_run", "ses_batch"].map(isBatchItemSession)).toEqual([true, false, false, false]);
  });

  test("says what was denied and why the batch paused", () => {
    setLocale("pt-BR");
    expect(describeDenied('shell: ls -la "/tmp/a: b"')).toBe('Comando não autorizado: ls -la "/tmp/a: b"');
    expect(describeDenied("write: /tmp/saida/x.json")).toBe("Gravação não autorizada: x.json");
    const text = describeIssue({ code: "repeated:operation_blocked", message: "O modelo tentou executar um comando." });
    expect(text).toContain("Cinco arquivos seguidos");
    expect(text).toContain("O modelo tentou executar um comando.");
  });

  test("a refused action is a detail, not a warning", () => {
    setLocale("pt-BR");
    expect([deniedCount(1), deniedCount(3)]).toEqual(["1 ação negada", "3 ações negadas"]);
    expect(resultWarnings(["operation_denied", "output_limit"])).toEqual(["output_limit"]);
  });

  test("the internet is off in new batches and older ones say they have it", () => {
    setLocale("pt-BR");
    expect(initialPacks(["organize", "web", "browser", "scripts"], true)).toEqual(["consult", "organize"]);
    expect(initialPacks(["web"], false)).toEqual(["consult", "web"]);
    expect(batchToForm(null).allowConnectors).toBe(false);
    const policy = { ...task().policy, operations: ["read", "web", "browser"] };
    const old = { source: { kind: "folder", path: "/tmp/entrada", extensions: [], recursive: false } } as unknown as NonNullable<ScheduledTaskView["batch"]>;
    expect(batchToForm(old).allowConnectors).toBe(true);
    expect(batchToForm(old, ["consult"]).allowConnectors).toBe(false);
    expect(taskPacks(task({ batch: old, policy }))).toEqual(["web", "browser"]);
    expect(taskPacks(task({ batch: { ...old, allowWeb: false }, policy }))).toEqual([]);
    expect(taskPacks(task({ batch: old, policy, packs: ["consult"] }))).toEqual(["consult"]);
    expect(keepsOldWebAccess(task({ batch: old, policy }))).toBe(true);
    expect(keepsOldWebAccess(task({ batch: old, policy, packs: ["web"] }))).toBe(false);
    expect(keepsOldWebAccess(task({ batch: { ...old, allowWeb: false }, policy }))).toBe(false);
    expect(keepsOldWebAccess(task({ policy }))).toBe(false);
    expect(renderToStaticMarkup(<SessionTaskStrip task={task({ batch: old, policy })} />)).toContain("Desligar</button>");
  });

  test("the pickers open in the chosen folder or in the workspace", () => {
    expect(pickerFolder("", undefined, "/Users/p/projeto")).toBe("/Users/p/projeto");
    expect(pickerFolder("/Users/p/projeto/entrada", undefined, "/Users/p/projeto")).toBe("/Users/p/projeto/entrada");
    expect(pickerFolder("/Users/p/sumiu", "source_unavailable", "/Users/p/projeto")).toBe("/Users/p/projeto");
    expect(pickerFolder("", undefined, "C:/Users/p/projeto")).toBe("C:\\Users\\p\\projeto");
    expect(pickerFolder("", undefined, "//servidor/pasta")).toBe("\\\\servidor\\pasta");
    expect(pickerFolder("", undefined, undefined)).toBeUndefined();
  });

  test("offers what was refused, once for each set of packs", () => {
    setLocale("pt-BR");
    const denials = [
      { action: "list", packs: ["consult" as const], files: 3, done: 0 },
      { action: "read", packs: ["consult" as const], files: 2, done: 1 },
      { action: "run_script", packs: ["scripts" as const], files: 1, done: 0 },
      { action: "read", packs: [], files: 1, done: 0 },
    ];
    expect(packRequests(task(), denials)).toEqual([
      { packs: ["consult"], actions: ["list", "read"], files: 3, done: 1 },
      { packs: ["scripts"], actions: ["run_script"], files: 1, done: 0 },
    ]);
    expect(packRequests(task({ packs: ["consult"], keptBlocked: ["scripts"] }), denials)).toEqual([]);
    const markup = renderToStaticMarkup(<PackRequests task={task()} run={run()} denials={denials.slice(0, 1)} />);
    expect(markup).toContain("O modelo quis listar a pasta (3 arquivos).");
    expect(markup).toContain("“Consultar arquivos”");
    expect(markup).toContain("Permitir e repetir");
    expect(markup).toContain("Manter bloqueado");
    // A refusal of another run is history, not a question.
    const denied = run({ denials: [{ operation: "shell", action: "list", target: "ls", packs: ["consult"], fault: "pack" }] });
    expect(renderToStaticMarkup(<RunCard task={task()} run={denied} />)).toContain("data-pack-request");
    expect(renderToStaticMarkup(<RunCard run={denied} />)).not.toContain("data-pack-request");
  });

  test("the conversation explains a refusal in plain words", () => {
    setLocale("pt-BR");
    const refused = (tag: string) => `The user rejected permission: Blocked by the autonomy policy: no. [permission ${tag}] Nobody is available.`;
    const show = (tag: string) => renderToStaticMarkup(<PermissionNotice errors={[null, refused(tag)]} />);
    expect(show("packs=consult,organize action=copy fault=pack")).toContain("O modelo quis copiar arquivos, o que está desligado neste workspace: “Consultar arquivos” e “Organizar arquivos”.");
    expect(show("packs=none action=read fault=outside")).toContain("envolve uma pasta que não está autorizada");
    expect(renderToStaticMarkup(<PermissionNotice errors={["command not found"]} />)).toBe("");
  });

  test("the strip offers the permissions that changed", () => {
    setLocale("pt-BR");
    const none = { operations: [], allowedDirectories: [], artifactTypes: [], allowedCommands: [] };
    const added = { ...none, operations: ["shell"], allowedCommands: ["ls *", "cat *"] };
    expect(describePolicyDelta(added)).toEqual(["Executar comandos", "Comandos: ls *, cat *"]);
    const strip = (change: Partial<ScheduledTaskView>) => renderToStaticMarkup(<SessionTaskStrip task={task(change)} />);
    expect(strip({ policyChange: { current: task().policy, added, removed: none } })).toContain("Atualizar permissões");
    expect(strip({})).not.toContain("Atualizar permissões");
  });

  test("a request the policy will answer is not shown to the person", () => {
    useScheduledTasksStore.setState({ tasks: [task()] });
    noteCreatedSession({ id: "ses_asking", parentID: "ses_task", title: "Resumo diário · nota.txt" });
    expect(permissionWait({ sessionID: "ses_asking", receivedAt: NOW }, NOW + 500)).toBe(2_500);
    expect(permissionWait({ sessionID: "ses_asking", receivedAt: NOW }, NOW + 5_000)).toBe(0);
    expect(permissionWait({ sessionID: "ses_chat", receivedAt: NOW }, NOW)).toBe(0);
  });

  test("a saved prompt can leave the file for the batch or fill it in", () => {
    const [variable] = parsePromptVariables("Resuma {{arquivo}}");
    expect(isBatchFileVariable(variable!)).toBe(true);
    expect(applyPromptVariables("Resuma {{arquivo}}", {})).toBe("Resuma {{arquivo}}");
    expect(applyPromptVariables("Resuma {{arquivo}}", { arquivo: "a.txt" })).toBe("Resuma a.txt");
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
