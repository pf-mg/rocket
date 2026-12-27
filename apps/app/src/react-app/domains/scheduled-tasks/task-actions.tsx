/** @jsxImportSource react */
import { useCallback, useState } from "react";
import type { ScheduledTaskPolicyChange, ScheduledTaskResolution, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { toast } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";
import { ConfirmModal } from "@/react-app/design-system/modals/confirm-modal";
import { changeScheduledTasks } from "./scheduled-tasks-store";
import { batchProgressText, describePolicyDelta, describeTaskError, formatDuration, formatTaskTime } from "./task-format";
import { fromDateTimeInput, postponeInOneHour, postponeTonight, toDateTimeInput } from "./task-schedule";

/** Runs one change at a time and explains a refusal. */
export function useTaskAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (change: Parameters<typeof changeScheduledTasks>[0]) => {
    setBusy(true);
    try {
      await changeScheduledTasks(change);
      return true;
    } catch (error) {
      toast.error(t("scheduled.action_failed"), { description: describeTaskError(error) });
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, run };
}

/** Why the task did not run, in one sentence. */
export function pendingText(task: ScheduledTaskView): string {
  const pending = task.pending;
  if (!pending) return "";
  const time = formatTaskTime(pending.scheduledFor);
  if (task.activeRun?.batch) return t("scheduled.pending_batch", { progress: batchProgressText(task.activeRun.batch) });
  const parts = [t(pending.kind === "interrupted" ? "scheduled.pending_interrupted" : "scheduled.pending_missed", { time })];
  if (pending.missedCount > 1) parts.push(t("scheduled.pending_others", { count: pending.missedCount - 1 }));
  if (task.lastDurationMs) parts.push(t("scheduled.last_duration", { duration: formatDuration(task.lastDurationMs) }));
  return parts.join(" ");
}

/** Run, postpone or skip a time that was missed or interrupted. */
export function PendingActions({ task }: { task: ScheduledTaskView }) {
  const { busy, run } = useTaskAction();
  const batch = Boolean(task.activeRun?.batch);
  const [customTime, setCustomTime] = useState<string | null>(null);
  const resolve = (resolution: ScheduledTaskResolution) =>
    run((client) => client.scheduledTaskAction(task.workspaceId, task.id, "resolve", resolution));
  const tonight = postponeTonight(Date.now());
  const until = customTime === null ? null : fromDateTimeInput(customTime);

  if (customTime !== null) {
    return (
      <form
        className="flex flex-wrap items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (until !== null) void resolve({ action: "postpone", until }).then((done) => { if (done) setCustomTime(null); });
        }}
      >
        <Input
          type="datetime-local"
          className="h-8 w-52"
          aria-label={t("scheduled.postpone_other")}
          value={customTime}
          onChange={(event) => setCustomTime(event.currentTarget.value)}
        />
        <Button type="submit" size="sm" disabled={busy || until === null || until <= Date.now()}>{t("scheduled.postpone")}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setCustomTime(null)}>{t("common.cancel")}</Button>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" disabled={busy} onClick={() => void resolve({ action: "run" })}>{t(batch ? "scheduled.batch_continue" : "scheduled.run_now")}</Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant="outline" disabled={busy} />}>{t("scheduled.postpone")}</DropdownMenuTrigger>
        <DropdownMenuContent className="w-auto">
          <DropdownMenuItem onClick={() => void resolve({ action: "postpone", until: postponeInOneHour(Date.now()) })}>
            {t("scheduled.postpone_hour")}
          </DropdownMenuItem>
          {tonight !== null ? (
            <DropdownMenuItem onClick={() => void resolve({ action: "postpone", until: tonight })}>
              {t("scheduled.postpone_tonight")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={() => setCustomTime(toDateTimeInput(postponeInOneHour(Date.now())))}>
            {t("scheduled.postpone_other")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void resolve({ action: "skip" })}>{t(batch ? "scheduled.batch_cancel" : "scheduled.skip")}</Button>
    </div>
  );
}

export function PolicyChangeList({ change }: { change: ScheduledTaskPolicyChange }) {
  return (
    <span className="block space-y-2" data-policy-change>
      {(["added", "removed"] as const).map((kind) => {
        const lines = describePolicyDelta(change[kind]);
        return lines.length ? (
          <span key={kind} className="block" data-policy-change-kind={kind}>
            <span className="block font-medium text-foreground">{t(`scheduled.policy_${kind}`)}</span>
            {lines.map((line) => <span key={line} className="block wrap-anywhere">{line}</span>)}
          </span>
        ) : null;
      })}
    </span>
  );
}

/** The task keeps what was approved until the person says otherwise. */
export function PolicyChangeNotice({ task }: { task: ScheduledTaskView }) {
  const { busy, run } = useTaskAction();
  // Kept as it was when the person opened it: that is what gets confirmed.
  const [asking, setAsking] = useState<ScheduledTaskPolicyChange | null>(null);
  if (!task.policyChange && !asking) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs" data-policy-changed>
      <p className="min-w-0 flex-1 basis-60 text-amber-11">{t("scheduled.policy_changed")}</p>
      <Button size="xs" variant="outline" disabled={busy || !task.policyChange} onClick={() => setAsking(task.policyChange)}>{t("scheduled.policy_update")}</Button>
      <ConfirmModal
        open={asking !== null}
        title={t("scheduled.policy_update_title")}
        message={asking ? (
          <span className="block space-y-3">
            <PolicyChangeList change={asking} />
            <span className="block">{t("scheduled.policy_update_hint")}</span>
          </span>
        ) : ""}
        confirmLabel={t("scheduled.policy_update")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => {
          const policy = asking?.current;
          setAsking(null);
          if (!policy) return;
          void run((client) => client.updateScheduledTaskPolicy(task.workspaceId, task.id, policy))
            .then((done) => { if (done) toast.success(t("scheduled.policy_updated")); });
        }}
        onCancel={() => setAsking(null)}
      />
    </div>
  );
}

export function DeleteTaskModal({ task, onClose }: { task: ScheduledTaskView | null; onClose: () => void }) {
  const { run } = useTaskAction();
  return (
    <ConfirmModal
      open={task !== null}
      title={t("scheduled.delete_title")}
      message={t(task?.batch ? "scheduled.delete_batch_message" : "scheduled.delete_message", { name: task?.name ?? "" })}
      confirmLabel={t("scheduled.delete")}
      cancelLabel={t("common.cancel")}
      variant="danger"
      onConfirm={() => {
        if (task) void run((client) => client.deleteScheduledTask(task.workspaceId, task.id));
        onClose();
      }}
      onCancel={onClose}
    />
  );
}
