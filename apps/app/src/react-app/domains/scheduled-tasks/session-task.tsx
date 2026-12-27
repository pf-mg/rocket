/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Loader2, MessageSquareText, Pause, Pencil, Play, Square, Trash2 } from "lucide-react";
import type { ScheduledTaskRun, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { openTargetFromLocalFilePath, type OpenTarget } from "@/react-app/domains/session/artifacts/open-target";
import { changeScheduledTasks, useScheduledTasksStore } from "./scheduled-tasks-store";
import { DeleteTaskModal, PendingActions, pendingText, useTaskAction } from "./task-actions";
import { TaskClock } from "./task-clock";
import {
  describeIssue,
  describeModel,
  describeSchedule,
  formatDuration,
  formatTaskTime,
  indicatorLabel,
  runStatusLabel,
} from "./task-format";

const RUNS_SHOWN = 10;
const FINISHED = new Set(["succeeded", "warnings", "failed", "blocked", "interrupted", "cancelled"]);

/** Line under the task name: what happens next. */
export function taskNextText(task: ScheduledTaskView): string {
  if (task.activeRun) return runStatusLabel(task.activeRun.status);
  if (task.state === "paused") return t("scheduled.status_task_paused");
  if (task.nextRunAt !== null) return t("scheduled.next_run", { time: formatTaskTime(task.nextRunAt) });
  return t(task.state === "completed" ? "scheduled.status_task_completed" : "scheduled.no_next_run");
}

/** Strip at the top of a session that has a scheduled task. */
export function SessionTaskStrip({ task, onOpenRun }: { task: ScheduledTaskView; onOpenRun?: (sessionId: string) => void }) {
  const { busy, run } = useTaskAction();
  const openEditor = useScheduledTasksStore((state) => state.openEditor);
  const [deleting, setDeleting] = useState(false);
  const act = (action: "pause" | "resume" | "run" | "cancel") =>
    void run((client) => client.scheduledTaskAction(task.workspaceId, task.id, action));
  const indicator = task.indicator ?? "scheduled";
  const asking = task.pending && task.pending.postponedUntil === null && !task.activeRun;

  return (
    <section
      className="shrink-0 border-b border-border bg-muted/30 px-3 py-2 sm:px-5"
      aria-label={t("scheduled.strip_label")}
      data-session-task-strip={task.id}
    >
      <div className="mx-auto flex w-full max-w-[800px] flex-wrap items-center gap-x-3 gap-y-1.5">
        <TaskClock indicator={indicator} label={indicatorLabel(indicator)} />
        <div className="min-w-0 flex-1 basis-48">
          <p className="truncate text-[13px] font-medium">{task.name}</p>
          <p className="truncate text-xs text-muted-foreground" data-session-task-next>
            {describeSchedule(task.schedule)} · {taskNextText(task)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {task.activeRun ? (
            <>
              {task.activeRun.status === "waiting" && task.activeRun.sessionId && onOpenRun ? (
                <Button size="sm" variant="outline" onClick={() => onOpenRun(task.activeRun!.sessionId!)}>{t("scheduled.answer")}</Button>
              ) : null}
              <StripButton label={t("scheduled.cancel_run")} disabled={busy} onClick={() => act("cancel")}><Square /></StripButton>
            </>
          ) : asking ? null : (
            <StripButton label={t("scheduled.run_now")} disabled={busy} onClick={() => act("run")}><Play /></StripButton>
          )}
          {task.state === "paused" ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act("resume")}>{t("scheduled.resume")}</Button>
          ) : task.state === "active" ? (
            <StripButton label={t("scheduled.pause")} disabled={busy} onClick={() => act("pause")}><Pause /></StripButton>
          ) : null}
          <StripButton label={t("scheduled.edit")} disabled={busy} onClick={() => openEditor({ task })}><Pencil /></StripButton>
          <StripButton label={t("scheduled.delete")} disabled={busy} onClick={() => setDeleting(true)}><Trash2 /></StripButton>
        </div>
      </div>
      {asking ? (
        <div className="mx-auto mt-2 flex w-full max-w-[800px] flex-wrap items-center justify-between gap-2 text-xs" data-session-task-pending>
          <p className="min-w-0 flex-1 basis-60 text-amber-11">{pendingText(task)}</p>
          <PendingActions task={task} />
        </div>
      ) : task.attention && !task.activeRun ? (
        <p className="mx-auto mt-1.5 w-full max-w-[800px] text-xs text-amber-11">{describeIssue(task.attention)}</p>
      ) : null}
      <DeleteTaskModal task={deleting ? task : null} onClose={() => setDeleting(false)} />
    </section>
  );
}

function StripButton({ label, disabled, onClick, children }: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button size="icon-sm" variant="ghost" aria-label={label} disabled={disabled} onClick={onClick} />}>
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** One card per run, oldest first, below the conversation. */
export function SessionTaskRuns({ task, onOpenRun, onOpenFile }: {
  task: ScheduledTaskView;
  onOpenRun?: (sessionId: string) => void;
  onOpenFile?: (target: OpenTarget) => void;
}) {
  const connection = useScheduledTasksStore((state) => state.connection);
  const [showAll, setShowAll] = useState(false);
  const { data } = useQuery({
    // The view changes whenever a run does, so it is what refreshes the list.
    queryKey: ["scheduled-task-runs", task.id, task.updatedAt, task.activeRun, task.lastRun, task.pending],
    enabled: connection !== null,
    placeholderData: (previous) => previous,
    queryFn: () => connection!.client.getScheduledTask(task.workspaceId, task.id),
  });
  const runs = data?.task.id === task.id ? data.runs : [];
  useMarkResultSeen(task);
  if (runs.length === 0) return null;

  const visible = [...runs].sort((left, right) => left.createdAt - right.createdAt).slice(showAll ? 0 : -RUNS_SHOWN);
  return (
    <section className="mt-6 space-y-2.5" aria-label={t("scheduled.runs")} data-session-task-runs>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">{t("scheduled.runs")}</h2>
        {visible.length < runs.length ? (
          <Button size="xs" variant="ghost" onClick={() => setShowAll(true)}>{t("scheduled.show_older")}</Button>
        ) : null}
      </div>
      {visible.map((run) => <RunCard key={run.id} run={run} onOpenRun={onOpenRun} onOpenFile={onOpenFile} />)}
    </section>
  );
}

/** Opening the session with the result on screen is what turns the clock back to blue. */
function useMarkResultSeen(task: ScheduledTaskView) {
  const run = task.lastRun;
  const unseen = run && !run.seen && !task.activeRun && FINISHED.has(run.status) ? run.id : null;
  useEffect(() => {
    if (!unseen) return;
    let sent = false;
    const mark = () => {
      if (sent || document.visibilityState !== "visible" || !document.hasFocus()) return;
      sent = true;
      void changeScheduledTasks((client) =>
        client.scheduledTaskAction(task.workspaceId, task.id, "seen", { runId: unseen })).catch(() => { sent = false; });
    };
    mark();
    window.addEventListener("focus", mark);
    document.addEventListener("visibilitychange", mark);
    return () => {
      window.removeEventListener("focus", mark);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [task.id, task.workspaceId, unseen]);
}

const STATUS_CLASS: Partial<Record<ScheduledTaskRun["status"], string>> = {
  succeeded: "bg-green-3 text-green-11",
  warnings: "bg-amber-3 text-amber-11",
  waiting: "bg-amber-3 text-amber-11",
  blocked: "bg-amber-3 text-amber-11",
  interrupted: "bg-amber-3 text-amber-11",
  failed: "bg-red-3 text-red-11",
};

export function RunCard({ run, onOpenRun, onOpenFile }: {
  run: ScheduledTaskRun;
  onOpenRun?: (sessionId: string) => void;
  onOpenFile?: (target: OpenTarget) => void;
}) {
  const active = run.status === "queued" || run.status === "running" || run.status === "waiting";
  const duration = run.startedAt !== null && run.finishedAt !== null ? formatDuration(run.finishedAt - run.startedAt) : null;
  const details = [duration, run.model ? describeModel(run.model) : null].filter(Boolean).join(" · ");
  return (
    <article className="rounded-2xl border border-border bg-card p-3.5 text-sm" data-task-run={run.id} data-task-run-status={run.status}>
      <header className="flex flex-wrap items-center gap-2">
        <time className="font-medium">{formatTaskTime(run.scheduledFor ?? run.createdAt)}</time>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_CLASS[run.status] ?? "bg-muted text-muted-foreground")}>
          {active && run.status !== "waiting" ? <Loader2 aria-hidden="true" className="size-3 animate-spin" /> : null}
          {runStatusLabel(run.status)}
        </span>
        {run.trigger !== "scheduled" ? <span className="text-xs text-muted-foreground">{t(`scheduled.trigger_${run.trigger}`)}</span> : null}
        {run.sessionId && onOpenRun ? (
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => onOpenRun(run.sessionId!)}>
            <MessageSquareText className="size-3.5" />
            {t(run.status === "waiting" ? "scheduled.answer" : "scheduled.open_conversation")}
          </Button>
        ) : null}
      </header>
      {details ? <p className="mt-1 text-xs text-muted-foreground">{details}</p> : null}
      {run.fallback ? (
        <p className="mt-1.5 text-xs text-amber-11" data-task-run-fallback={run.fallback.code}>
          {t("scheduled.fallback_used", { time: formatTaskTime(run.fallback.at), reason: describeIssue(run.fallback) })}
        </p>
      ) : null}
      {run.error ? <p className="mt-1.5 text-[13px] text-muted-foreground wrap-anywhere">{describeIssue(run.error)}</p> : null}
      {run.summary ? <p className="mt-2 line-clamp-6 whitespace-pre-wrap text-[13px] leading-5 wrap-anywhere">{run.summary}</p> : null}
      {run.blockedOperations.length > 0 ? (
        <details className="mt-2 text-xs text-amber-11">
          <summary className="cursor-pointer">{t("scheduled.blocked_operations", { count: run.blockedOperations.length })}</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground wrap-anywhere">
            {run.blockedOperations.map((operation) => <li key={operation}>{operation}</li>)}
          </ul>
        </details>
      ) : null}
      {run.warnings.map((warning) => (
        <p key={warning} className="mt-1.5 text-xs text-amber-11">{describeIssue({ code: warning, message: warning })}</p>
      ))}
      {run.files.length > 0 ? (
        <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label={t("scheduled.files")}>
          {run.files.map((file) => {
            const target = openTargetFromLocalFilePath(file.path, "scheduled task");
            const label = file.path.split(/[\\/]/).pop() || file.path;
            return (
              <li key={file.path} className="min-w-0">
                <Button
                  size="xs"
                  variant="outline"
                  className="max-w-64"
                  title={file.path}
                  disabled={!target || !onOpenFile}
                  onClick={() => { if (target) onOpenFile?.(target); }}
                >
                  <FileText className="size-3.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </article>
  );
}
