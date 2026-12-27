/** @jsxImportSource react */
import { memo, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Check, ChevronRight, FileSpreadsheet, FolderOpen, Loader2, Pause, Play, RotateCcw, Square, Undo2 } from "lucide-react";
import type { ScheduledTaskBatchItem, ScheduledTaskBatchRun, ScheduledTaskRun, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { openDesktopPath } from "@/app/lib/desktop";
import { isDesktopRuntime } from "@/app/lib/runtime-env";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/sonner";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { openTargetFromLocalFilePath, type OpenTarget } from "@/react-app/domains/session/artifacts/open-target";
import { matchesFilter, useBatchItems, type BatchFilter } from "./batch-items";
import { PackRequests } from "./pack-requests";
import { useTaskAction } from "./task-actions";
import {
  batchProgressText,
  deniedCount,
  describeDenied,
  describeIssue,
  describeModel,
  describeTaskError,
  formatCount,
  formatDuration,
  formatTaskTime,
  resultWarnings,
  runStatusLabel,
  RUN_STATUS_CLASS,
} from "./task-format";

const ROW_HEIGHT = 36;
const FILTERS: BatchFilter[] = ["all", "done", "failed", "blocked", "remaining"];

const ITEM_CLASS: Record<ScheduledTaskBatchItem["status"], string> = {
  pending: "text-muted-foreground",
  running: "text-foreground",
  waiting: "text-amber-11",
  done: "text-green-11",
  failed: "text-red-11",
  blocked: "text-amber-11",
};

function filterCount(batch: ScheduledTaskBatchRun, filter: BatchFilter): number {
  if (filter === "all") return batch.total;
  return filter === "remaining" ? batch.remaining + batch.running : batch[filter];
}

/** One batch: progress, what can be done about it and its files. */
export function BatchCard({ task, run, defaultOpen, onOpenRun, onOpenFile }: {
  task: ScheduledTaskView;
  run: ScheduledTaskRun;
  defaultOpen: boolean;
  onOpenRun?: (sessionId: string) => void;
  onOpenFile?: (target: OpenTarget) => void;
}) {
  const batch = run.batch!;
  const { busy, run: change } = useTaskAction();
  const [open, setOpen] = useState<boolean | null>(null);
  const [filter, setFilter] = useState<BatchFilter>("all");
  const expanded = open ?? defaultOpen;
  const running = run.status === "queued" || run.status === "running" || run.status === "waiting";
  const others = task.activeRun !== null && task.activeRun.id !== run.id;
  const finished = batch.done + batch.failed + batch.blocked;
  const unanswered = batch.failed + batch.blocked;
  const csv = batch.csvPath ? openTargetFromLocalFilePath(batch.csvPath, "scheduled task") : null;

  const act = (action: "pause" | "continue" | "retry-failed") =>
    void change((client) => client.scheduledBatchAction(task.workspaceId, task.id, run.id, action));
  const returnFiles = () => void change(async (client) => {
    const { returned, failed } = await client.returnScheduledBatchFiles(task.workspaceId, task.id, run.id);
    if (failed) toast.error(t("scheduled.batch_returned_some", { returned: formatCount(returned), failed: formatCount(failed) }));
    else toast.success(t("scheduled.batch_returned", { count: formatCount(returned) }));
  });

  if (batch.total === 0) {
    return (
      <article className="rounded-2xl border border-border bg-card px-3.5 py-2.5 text-xs text-muted-foreground" data-task-run={run.id} data-task-run-status={run.status}>
        <time className="font-medium text-foreground">{formatTaskTime(run.scheduledFor ?? run.createdAt)}</time>
        {" · "}{run.error ? describeIssue(run.error) : t(batch.found ? "scheduled.batch_nothing_new" : "scheduled.batch_none_found")}
      </article>
    );
  }

  const details = [
    batchProgressText(batch),
    batch.failed ? t("scheduled.batch_failed_count", { count: formatCount(batch.failed) }) : null,
    batch.blocked ? t("scheduled.batch_blocked_count", { count: formatCount(batch.blocked) }) : null,
    running && batch.estimateMs ? t("scheduled.batch_time_left", { duration: formatDuration(batch.estimateMs) }) : null,
    !running && run.startedAt !== null && run.finishedAt !== null ? formatDuration(run.finishedAt - run.startedAt) : null,
  ].filter(Boolean).join(" · ");

  return (
    <article className="rounded-2xl border border-border bg-card p-3.5 text-sm" data-task-run={run.id} data-task-run-status={run.status} data-task-batch>
      <header className="flex flex-wrap items-center gap-2">
        <time className="font-medium">{formatTaskTime(run.scheduledFor ?? run.createdAt)}</time>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", RUN_STATUS_CLASS[run.status] ?? "bg-muted text-muted-foreground")}>
          {running && run.status !== "waiting" ? <Loader2 aria-hidden="true" className="size-3 animate-spin" /> : null}
          {runStatusLabel(run.status)}
        </span>
        {run.trigger !== "scheduled" ? <span className="text-xs text-muted-foreground">{t(`scheduled.trigger_${run.trigger}`)}</span> : null}
      </header>

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={batch.total}
        aria-valuenow={finished}
        aria-valuetext={batchProgressText(batch)}
        className="mt-3 flex h-2 overflow-hidden rounded-full bg-muted"
      >
        <span className="bg-green-9 transition-[width]" style={{ width: `${(batch.done / batch.total) * 100}%` }} />
        <span className="bg-amber-9 transition-[width]" style={{ width: `${(batch.blocked / batch.total) * 100}%` }} />
        <span className="bg-red-9 transition-[width]" style={{ width: `${(batch.failed / batch.total) * 100}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground tabular-nums" data-batch-progress>{details}</p>
      {batch.test && !running && batch.estimateMs ? (
        <p className="mt-1.5 text-[13px]" data-batch-estimate>
          {t("scheduled.batch_estimate", { count: formatCount(batch.found), duration: formatDuration(batch.estimateMs) })}
        </p>
      ) : null}
      {run.fallback ? (
        <p className="mt-1.5 text-xs text-amber-11" data-task-run-fallback={run.fallback.code}>
          {t("scheduled.fallback_used", { time: formatTaskTime(run.fallback.at), reason: describeIssue(run.fallback) })}
        </p>
      ) : null}
      {run.error && !running ? <p className="mt-1.5 text-[13px] text-muted-foreground wrap-anywhere">{describeIssue(run.error)}</p> : null}
      {run.warnings.map((warning) => (
        <p key={warning} className="mt-1.5 text-xs text-amber-11">{describeIssue({ code: warning, message: warning })}</p>
      ))}

      {defaultOpen && !others ? <PackRequests task={task} run={run} denials={batch.denied ?? []} /> : null}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5" data-batch-actions>
        {running ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => act("pause")}><Pause className="size-3.5" />{t("scheduled.batch_pause")}</Button>
        ) : !others && batch.remaining > 0 && !batch.test ? (
          <Button size="xs" disabled={busy} onClick={() => act("continue")}><Play className="size-3.5" />{t("scheduled.batch_continue")}</Button>
        ) : null}
        {running || run.status === "paused" ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void change((client) => client.scheduledTaskAction(task.workspaceId, task.id, "cancel"))}>
            <Square className="size-3.5" />{t("scheduled.batch_cancel")}
          </Button>
        ) : null}
        {batch.test && !running && !task.activeRun && task.state === "paused" ? (
          <Button size="xs" disabled={busy} onClick={() => void change((client) => client.scheduledTaskAction(
            task.workspaceId, task.id, task.schedule.kind === "once" && task.schedule.at <= Date.now() ? "run" : "resume",
          ))}>
            <Check className="size-3.5" />
            {t(task.schedule.kind === "once" && task.schedule.at <= Date.now() ? "scheduled.batch_run_all" : "scheduled.batch_activate", { count: formatCount(batch.found) })}
          </Button>
        ) : null}
        {!running && !others && unanswered > 0 ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => act("retry-failed")}>
            <RotateCcw className="size-3.5" />{t("scheduled.batch_retry_failed", { count: formatCount(unanswered) })}
          </Button>
        ) : null}
        {csv && onOpenFile ? (
          <Button size="xs" variant="outline" onClick={() => onOpenFile(csv)}><FileSpreadsheet className="size-3.5" />{t("scheduled.batch_open_csv")}</Button>
        ) : null}
        {isDesktopRuntime() && batch.done > 0 ? (
          <Button size="xs" variant="outline" onClick={() => void openDesktopPath(batch.outputDirectory).catch((error) => toast.error(describeTaskError(error)))}>
            <FolderOpen className="size-3.5" />{t("scheduled.batch_open_folder")}
          </Button>
        ) : null}
        {!running && batch.moved > 0 ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={returnFiles}>
            <Undo2 className="size-3.5" />{t("scheduled.batch_return", { count: formatCount(batch.moved) })}
          </Button>
        ) : null}
      </div>

      <button
        type="button"
        className="mt-3 flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        aria-expanded={expanded}
        onClick={() => setOpen(!expanded)}
      >
        <ChevronRight aria-hidden="true" className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
        {t("scheduled.batch_files_title")}
      </button>
      {expanded ? (
        <BatchFiles task={task} run={run} batch={batch} filter={filter} onFilter={setFilter} onOpenRun={onOpenRun} />
      ) : null}
    </article>
  );
}

function BatchFiles({ task, run, batch, filter, onFilter, onOpenRun }: {
  task: ScheduledTaskView;
  run: ScheduledTaskRun;
  batch: ScheduledTaskBatchRun;
  filter: BatchFilter;
  onFilter: (filter: BatchFilter) => void;
  onOpenRun?: (sessionId: string) => void;
}) {
  const { items, loaded } = useBatchItems({ workspaceId: task.workspaceId, taskId: task.id, run, open: true });
  const shown = useMemo(() => filter === "all" ? items : items.filter((item) => matchesFilter(item, filter)), [filter, items]);
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  return (
    <div className="mt-2" data-batch-files>
      <div className="flex flex-wrap gap-1" role="group" aria-label={t("scheduled.batch_filter")}>
        {FILTERS.map((entry) => {
          const count = filterCount(batch, entry);
          return (
            <Button
              key={entry}
              size="xs"
              variant={filter === entry ? "secondary" : "ghost"}
              aria-pressed={filter === entry}
              disabled={count === 0 && filter !== entry}
              onClick={() => onFilter(entry)}
            >
              {t(`scheduled.batch_filter_${entry}`)} <span className="tabular-nums opacity-70">{formatCount(count)}</span>
            </Button>
          );
        })}
      </div>
      <div
        ref={scroller}
        role="table"
        aria-label={t("scheduled.batch_files_title")}
        aria-rowcount={shown.length}
        className="mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-border"
      >
        {shown.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">{t(loaded ? "scheduled.batch_filter_empty" : "scheduled.batch_reading")}</p>
        ) : (
          <div className="relative w-full" style={{ height: rows.getTotalSize() }}>
            {rows.getVirtualItems().map((row) => (
              <BatchRow key={shown[row.index]!.index} item={shown[row.index]!} position={row.index} top={row.start} onOpenRun={onOpenRun} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** The result is fine: what was refused is told only to who asks. */
export function DeniedDetail({ operations }: { operations: string[] }) {
  return (
    // The row opens the conversation; this does not.
    <span className="ml-auto shrink-0" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
      <Popover>
        <PopoverTrigger className="rounded text-[11px] text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground" data-batch-denied>
          {deniedCount(operations.length)}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-96 max-w-[90vw] gap-2 rounded-xl p-3 text-xs">
          <p>{t("scheduled.denied_explain")}</p>
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground wrap-anywhere">
            {operations.map((operation) => <li key={operation}>{describeDenied(operation)}</li>)}
          </ul>
        </PopoverContent>
      </Popover>
    </span>
  );
}

const BatchRow = memo(function BatchRow({ item, position, top, onOpenRun }: {
  item: ScheduledTaskBatchItem;
  position: number;
  top: number;
  onOpenRun?: (sessionId: string) => void;
}) {
  const warnings = resultWarnings(item.warnings);
  const notes = warnings.map((warning) => describeIssue({ code: warning, message: warning }));
  const reason = item.error ? describeIssue(item.error) : item.preview ?? "";
  const text = item.error?.code === "operation_blocked" && item.blockedOperations[0]
    ? describeDenied(item.blockedOperations[0])
    : reason;
  const warned = item.status === "done" && warnings.some((warning) => warning !== "returned");
  const model = item.model ? describeModel(item.model) : "";
  const open = item.sessionId && onOpenRun ? () => onOpenRun(item.sessionId!) : null;
  return (
    <div
      role="row"
      aria-rowindex={position + 1}
      tabIndex={open ? 0 : undefined}
      className={cn(
        "absolute inset-x-0 grid grid-cols-[minmax(0,2fr)_88px_minmax(0,1.2fr)_minmax(0,2.4fr)] items-center gap-3 border-b border-border px-3 text-xs last:border-b-0",
        open && "cursor-pointer hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none",
      )}
      style={{ height: ROW_HEIGHT, transform: `translateY(${top}px)` }}
      title={[item.name, reason, ...item.blockedOperations, ...notes].filter(Boolean).join("\n")}
      data-batch-item={item.index}
      data-batch-item-status={item.status}
      onClick={open ?? undefined}
      onKeyDown={open ? (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      } : undefined}
    >
      <span role="cell" className="truncate font-medium">{item.name}</span>
      <span role="cell" className={cn("truncate", warned ? "text-amber-11" : ITEM_CLASS[item.status])}>{t(`scheduled.batch_item_${warned ? "warning" : item.status}`)}</span>
      <span role="cell" className="truncate text-muted-foreground">{model}</span>
      <span role="cell" className="flex min-w-0 items-center gap-2">
        <span className={cn("min-w-0 truncate", notes.length ? "text-amber-11" : "text-muted-foreground")}>{notes.join(" ") || text}</span>
        {item.status === "done" && item.blockedOperations.length > 0 ? <DeniedDetail operations={item.blockedOperations} /> : null}
      </span>
    </div>
  );
});
