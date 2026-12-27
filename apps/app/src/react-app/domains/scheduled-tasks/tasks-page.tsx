/** @jsxImportSource react */
import { useState } from "react";
import { CalendarClock, MoreHorizontal, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import type { ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/i18n";
import { canResume, taskNextText } from "./session-task";
import { useScheduledTasksStore } from "./scheduled-tasks-store";
import { DeleteTaskModal, PendingActions, pendingText, useTaskAction } from "./task-actions";
import { TaskClock } from "./task-clock";
import { describeBatchSource, describeSchedule, formatTaskTime, indicatorLabel, originLabel, runStatusLabel } from "./task-format";
import { isRunning } from "./task-schedule";

const MAX_CONCURRENCY = 8;

/** Scheduled tasks of every workspace. */
export function ScheduledTasksPage({ onOpenSession }: { onOpenSession: (workspaceId: string, sessionId: string) => void }) {
  const tasks = useScheduledTasksStore((state) => state.tasks);
  const connected = useScheduledTasksStore((state) => state.connection !== null);
  const openEditor = useScheduledTasksStore((state) => state.openEditor);
  const [deleting, setDeleting] = useState<ScheduledTaskView | null>(null);
  const sorted = [...tasks].sort((left, right) =>
    (left.nextRunAt ?? Number.MAX_SAFE_INTEGER) - (right.nextRunAt ?? Number.MAX_SAFE_INTEGER) || left.name.localeCompare(right.name));

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-6 py-8" data-scheduled-tasks-page>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="text-xl font-semibold">{t("scheduled.page_title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("scheduled.page_description")}</p>
        </div>
        <Button disabled={!connected} onClick={() => openEditor({})}><Plus className="size-4" />{t("scheduled.new_task")}</Button>
      </div>

      {sorted.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-14 text-center">
          <CalendarClock aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-3 font-medium">{t(connected ? "scheduled.empty_title" : "scheduled.connecting")}</p>
          {connected ? <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{t("scheduled.empty_description")}</p> : null}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {sorted.map((task) => (
            <TaskRow key={task.id} task={task} onOpenSession={onOpenSession} onDelete={() => setDeleting(task)} />
          ))}
        </ul>
      )}

      <ProviderLimits />
      <DeleteTaskModal task={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}

function TaskRow({ task, onOpenSession, onDelete }: {
  task: ScheduledTaskView;
  onOpenSession: (workspaceId: string, sessionId: string) => void;
  onDelete: () => void;
}) {
  const { busy, run } = useTaskAction();
  const openEditor = useScheduledTasksStore((state) => state.openEditor);
  const act = (action: "pause" | "resume" | "run") =>
    void run((client) => client.scheduledTaskAction(task.workspaceId, task.id, action));
  const asking = task.pending && task.pending.postponedUntil === null && !isRunning(task);
  const openSession = () => onOpenSession(task.workspaceId, task.sessionId);

  return (
    <li className="rounded-2xl border border-border bg-card p-4" data-scheduled-task={task.id}>
      <div className="flex items-start gap-3">
        <span className="mt-1 flex size-3.5 shrink-0">
          {task.indicator ? <TaskClock indicator={task.indicator} label={indicatorLabel(task.indicator)} /> : null}
        </span>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={openSession}>
          <span className="block truncate text-sm font-medium">{task.name}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {[task.workspaceName, describeSchedule(task.schedule), task.batch ? describeBatchSource(task.batch.source) : null].filter(Boolean).join(" · ")}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {taskNextText(task)}
            {task.lastRun ? ` · ${t("scheduled.last_run", {
              time: formatTaskTime(task.lastRun.scheduledFor ?? task.lastRun.createdAt),
              status: runStatusLabel(task.lastRun.status).toLocaleLowerCase(),
            })}` : ""}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          {!task.activeRun && !asking ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act("run")}><Play className="size-3.5" />{t("scheduled.run_now")}</Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={t("scheduled.more_actions", { name: task.name })} />}>
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto">
              {task.state === "active" ? (
                <DropdownMenuItem onClick={() => act("pause")}><Pause className="size-4" />{t("scheduled.pause")}</DropdownMenuItem>
              ) : canResume(task) ? (
                <DropdownMenuItem onClick={() => act("resume")}><Play className="size-4" />{t("scheduled.resume")}</DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onClick={() => {
                openSession();
                openEditor({ task });
              }}><Pencil className="size-4" />{t("scheduled.edit")}</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={onDelete}><Trash2 className="size-4" />{t("scheduled.delete")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {asking ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
          <p className="min-w-0 flex-1 basis-60 text-amber-11">{pendingText(task)}</p>
          <PendingActions task={task} />
        </div>
      ) : null}
    </li>
  );
}

/** How many runs each provider handles at once, for all tasks together. */
function ProviderLimits() {
  const providers = useScheduledTasksStore((state) => state.providers);
  const settings = useScheduledTasksStore((state) => state.settings);
  const { busy, run } = useTaskAction();
  if (!settings || providers.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border p-4" data-task-provider-limits>
      <h3 className="text-sm font-medium">{t("scheduled.limits_title")}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{t("scheduled.limits_description")}</p>
      <ul className="mt-3 space-y-2">
        {providers.map((provider) => (
          <li key={provider.providerID} className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">{provider.providerID} <span className="text-xs text-muted-foreground">{originLabel(provider.origin)}</span></span>
            <select
              className="h-8 rounded-lg border border-border bg-background px-2 text-sm"
              aria-label={t("scheduled.limits_label", { provider: provider.providerID })}
              value={provider.limit}
              disabled={busy}
              onChange={(event) => {
                const limit = Number(event.currentTarget.value);
                void run((client) => client.updateScheduledTaskSettings({
                  providerConcurrency: { ...settings.providerConcurrency, [provider.providerID]: limit },
                }));
              }}
            >
              {Array.from({ length: MAX_CONCURRENCY }, (_, index) => index + 1).map((value) => (
                <option key={value} value={value}>{value === provider.defaultLimit ? t("scheduled.limits_default", { value }) : value}</option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}
