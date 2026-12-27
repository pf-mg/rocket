/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Loader2, MessageSquareText, Pause, Pencil, Play, Square, Trash2 } from "lucide-react";
import type { ScheduledTaskRun, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { WEB_PACKS } from "@/app/lib/permission-packs";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "@/components/ui/sonner";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { openTargetFromLocalFilePath, type OpenTarget } from "@/react-app/domains/session/artifacts/open-target";
import { changeScheduledTasks, useScheduledTasksStore } from "./scheduled-tasks-store";
import { BatchCard } from "./batch-card";
import { DeleteTaskModal, PendingActions, pendingText, PolicyChangeNotice, useTaskAction } from "./task-actions";
import { taskPacks } from "./batch-form";
import { PackRequests } from "./pack-requests";
import { TaskClock } from "./task-clock";
import {
  batchProgressText,
  deniedCount,
  describeDenied,
  describeIssue,
  describeModel,
  describeSchedule,
  formatDuration,
  formatTaskTime,
  indicatorLabel,
  runStatusLabel,
  RUN_STATUS_CLASS,
} from "./task-format";
import { isRunning } from "./task-schedule";

const RUNS_SHOWN = 10;
const FINISHED = new Set(["succeeded", "warnings", "failed", "blocked", "interrupted", "cancelled"]);

/** Line under the task name: what happens next. */
export function taskNextText(task: ScheduledTaskView): string {
  if (task.activeRun) {
    const status = runStatusLabel(task.activeRun.status);
    return task.activeRun.batch ? `${status} · ${batchProgressText(task.activeRun.batch)}` : status;
  }
  if (awaitsApproval(task)) return t("scheduled.batch_tested");
  if (task.state === "paused") return t("scheduled.status_task_paused");
  if (task.nextRunAt !== null) return t("scheduled.next_run", { time: formatTaskTime(task.nextRunAt) });
  return t(task.state === "completed" ? "scheduled.status_task_completed" : "scheduled.no_next_run");
}

/** Saved to be tried with a few files, and not started for real yet. */
export function awaitsApproval(task: ScheduledTaskView): boolean {
  return task.state === "paused" && !task.activeRun && task.lastRun?.batch?.test === true;
}

/** A batch meant to run once, now, has no time ahead to go back to. */
export function canResume(task: ScheduledTaskView): boolean {
  return task.state === "paused" && !(task.batch && task.schedule.kind === "once" && task.schedule.at <= Date.now());
}

/** Batches from before the option still have what the person never chose. */
export function keepsOldWebAccess(task: ScheduledTaskView): boolean {
  return task.batch !== null && !task.packs && task.batch.allowWeb === undefined
    && task.policy.operations.some((operation) => operation === "web" || operation === "browser");
}

/** Strip at the top of a session that has a scheduled task. */
export function SessionTaskStrip({ task, onOpenRun }: { task: ScheduledTaskView; onOpenRun?: (sessionId: string) => void }) {
  const { busy, run } = useTaskAction();
  const openEditor = useScheduledTasksStore((state) => state.openEditor);
  const [deleting, setDeleting] = useState(false);
  const act = (action: "pause" | "resume" | "run" | "cancel") =>
    void run((client) => client.scheduledTaskAction(task.workspaceId, task.id, action));
  const asking = task.pending && task.pending.postponedUntil === null && !isRunning(task);
  const batch = task.activeRun?.batch ? task.activeRun : null;
  const actBatch = (action: "pause" | "continue") => {
    if (batch) void run((client) => client.scheduledBatchAction(task.workspaceId, task.id, batch.id, action));
  };
  // Works for a paused batch too, which the editor could only start over.
  const turnWebOff = () => {
    if (!task.batch) return;
    const { source, output, editOriginals, moveProcessed, onlyChanged } = task.batch;
    void run((client) => client.updateScheduledTask(task.workspaceId, task.id, {
      batch: { source, output, editOriginals, moveProcessed, onlyChanged, allowWeb: false, allowConnectors: false },
      packs: taskPacks(task).filter((pack) => !WEB_PACKS.includes(pack)),
    })).then((done) => { if (done) toast.success(t("scheduled.batch_web_turned_off")); });
  };

  return (
    <section
      className="shrink-0 border-b border-border bg-muted/30 px-3 py-2 sm:px-5"
      aria-label={t("scheduled.strip_label")}
      data-session-task-strip={task.id}
    >
      <div className="mx-auto flex w-full max-w-[800px] flex-wrap items-center gap-x-3 gap-y-1.5">
        {task.indicator ? <TaskClock indicator={task.indicator} label={indicatorLabel(task.indicator)} /> : null}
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
              {batch && !asking ? batch.status === "paused" ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => actBatch("continue")}>{t("scheduled.batch_continue")}</Button>
              ) : (
                <StripButton label={t("scheduled.batch_pause")} disabled={busy} onClick={() => actBatch("pause")}><Pause /></StripButton>
              ) : null}
              <StripButton label={t(batch ? "scheduled.batch_cancel" : "scheduled.cancel_run")} disabled={busy} onClick={() => act("cancel")}><Square /></StripButton>
            </>
          ) : asking ? null : (
            <StripButton label={t("scheduled.run_now")} disabled={busy} onClick={() => act("run")}><Play /></StripButton>
          )}
          {canResume(task) ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act("resume")}>{t("scheduled.resume")}</Button>
          ) : task.state === "active" && !(batch && task.nextRunAt === null) ? (
            <StripButton label={t(batch ? "scheduled.pause_schedule" : "scheduled.pause")} disabled={busy} onClick={() => act("pause")}><Pause /></StripButton>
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
      ) : task.attention && !isRunning(task) ? (
        <p className="mx-auto mt-1.5 w-full max-w-[800px] text-xs text-amber-11">{describeIssue(task.attention)}</p>
      ) : null}
      {task.policyChange || keepsOldWebAccess(task) ? (
        <div className="mx-auto mt-1.5 w-full max-w-[800px] space-y-1.5">
          {keepsOldWebAccess(task) ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs" data-batch-old-web>
              <p className="min-w-0 flex-1 basis-60 text-amber-11">{t("scheduled.batch_web_notice")}</p>
              <Button size="xs" variant="outline" disabled={busy} onClick={turnWebOff}>{t("scheduled.batch_web_turn_off")}</Button>
            </div>
          ) : null}
          <PolicyChangeNotice task={task} />
        </div>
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
  const latest = visible.findLast((run) => run.batch?.total !== 0);
  return (
    <section className="mt-6 space-y-2.5" aria-label={t("scheduled.runs")} data-session-task-runs>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">{t("scheduled.runs")}</h2>
        {visible.length < runs.length ? (
          <Button size="xs" variant="ghost" onClick={() => setShowAll(true)}>{t("scheduled.show_older")}</Button>
        ) : null}
      </div>
      {visible.map((stored) => {
        // The task is read more often than its history.
        const run = [task.activeRun, task.lastRun].find((fresh) => fresh?.id === stored.id) ?? stored;
        // Until its files are listed, a batch has nothing but its status to show.
        return run.batch ? (
          <BatchCard key={run.id} task={task} run={run} defaultOpen={run.id === latest?.id} onOpenRun={onOpenRun} onOpenFile={onOpenFile} />
        ) : <RunCard key={run.id} task={run.id === latest?.id ? task : undefined} run={run} onOpenRun={onOpenRun} onOpenFile={onOpenFile} />;
      })}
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

export function RunCard({ task, run, onOpenRun, onOpenFile }: {
  /** Only the latest run may change the task. */
  task?: ScheduledTaskView;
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
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", RUN_STATUS_CLASS[run.status] ?? "bg-muted text-muted-foreground")}>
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
      {task && !active ? <PackRequests task={task} run={run} denials={run.denials ?? []} /> : null}
      {run.blockedOperations.length > 0 ? (
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer">{deniedCount(run.blockedOperations.length)}</summary>
          <p className="mt-1">{t("scheduled.denied_explain_run")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 wrap-anywhere">
            {run.blockedOperations.map((operation) => <li key={operation}>{describeDenied(operation)}</li>)}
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
