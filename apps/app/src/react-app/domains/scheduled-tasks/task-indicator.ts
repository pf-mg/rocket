import type { ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { t } from "@/i18n";
import { batchProgressText, formatTaskTime, indicatorLabel } from "./task-format";
import type { VisibleTaskIndicator } from "./task-clock";

/**
 * State of the clock beside a session. The clock replaces the dot on the right,
 * so it also carries what the dot would say about the conversation itself.
 */
export function sessionClock(
  task: Pick<ScheduledTaskView, "indicator" | "nextRunAt" | "activeRun"> | null,
  session: { needsAttention: boolean; unread: boolean },
): { indicator: VisibleTaskIndicator; label: string } | null {
  if (!task?.indicator) return null;
  const batch = task.activeRun?.batch;
  const label = (indicator: VisibleTaskIndicator) => batch
    ? [indicator === "running" ? "" : indicatorLabel(indicator), batchProgressText(batch)].filter(Boolean).join(" · ")
    : indicator === "scheduled" && task.nextRunAt !== null
      ? t("scheduled.next_run", { time: formatTaskTime(task.nextRunAt) })
      : indicatorLabel(indicator);
  if (task.indicator === "running" || task.indicator === "attention" || task.indicator === "failed") {
    return { indicator: task.indicator, label: label(task.indicator) };
  }
  if (session.needsAttention) return { indicator: "attention", label: t("workspace_list.session_needs_attention") };
  if (session.unread && task.indicator !== "result") return { indicator: "result", label: t("workspace_list.session_unread") };
  return { indicator: task.indicator, label: label(task.indicator) };
}
