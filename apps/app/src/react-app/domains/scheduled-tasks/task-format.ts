import type {
  ScheduledTaskBatchCounts,
  ScheduledTaskBatchSource,
  ScheduledTaskIndicator,
  ScheduledTaskIssue,
  ScheduledTaskModel,
  ScheduledTaskOrigin,
  ScheduledTaskPolicyDelta,
  ScheduledTaskRunStatus,
  ScheduledTaskSchedule,
} from "@openwork/types/scheduled-tasks";

import { currentLocale, t } from "@/i18n";
import { OpenworkServerError } from "@/app/lib/openwork-server";
import { localTimezone } from "./task-schedule";

/** Date and time, in this computer's timezone unless another one is given. */
export function formatTaskTime(value: number, timezone?: string): string {
  return new Intl.DateTimeFormat(currentLocale(), {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    ...(timezone ? { timeZone: timezone } : {}),
  }).format(value);
}

export function weekdayName(day: number, style: "short" | "long" = "short"): string {
  // 4 January 1970 was a Sunday.
  return new Intl.DateTimeFormat(currentLocale(), { weekday: style, timeZone: "UTC" }).format(Date.UTC(1970, 0, 4 + day));
}

export function describeSchedule(schedule: ScheduledTaskSchedule): string {
  if (schedule.kind === "once") return t("scheduled.once_at", { time: formatTaskTime(schedule.at) });
  const time = `${String(schedule.hour).padStart(2, "0")}:${String(schedule.minute).padStart(2, "0")}`;
  const zone = schedule.timezone === localTimezone() ? "" : ` (${schedule.timezone})`;
  if (schedule.kind === "daily") return `${t("scheduled.daily_at", { time })}${zone}`;
  const days = new Intl.ListFormat(currentLocale(), { type: "conjunction" })
    .format(schedule.daysOfWeek.map((day) => weekdayName(day)));
  return `${t("scheduled.weekly_at", { days, time })}${zone}`;
}

export function describeBatchSource(source: ScheduledTaskBatchSource): string {
  if (source.kind === "folder") return t("scheduled.batch_folder_name", { name: source.path.split(/[\\/]/).filter(Boolean).pop() ?? source.path });
  return t(source.paths.length === 1 ? "scheduled.batch_one_file" : "scheduled.batch_files", { count: formatCount(source.paths.length) });
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`;
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat(currentLocale()).format(value);
}

export function formatBytes(bytes: number): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
  const step = Math.min(units.length - 1, bytes < 1 ? 0 : Math.floor(Math.log10(bytes) / 3));
  return new Intl.NumberFormat(currentLocale(), { style: "unit", unit: units[step], maximumFractionDigits: 1 }).format(bytes / 1000 ** step);
}

/** "312 de 1.000 arquivos" */
export function batchProgressText(batch: Pick<ScheduledTaskBatchCounts, "done" | "failed" | "blocked" | "total">): string {
  return t("scheduled.batch_progress", {
    done: formatCount(batch.done + batch.failed + batch.blocked),
    total: formatCount(batch.total),
  });
}

export function describeModel(model: ScheduledTaskModel): string {
  return `${model.providerID}/${model.modelID}${model.variant ? ` · ${model.variant}` : ""}`;
}

export function originLabel(origin: ScheduledTaskOrigin): string {
  return t(`scheduled.origin_${origin}`);
}

export function runStatusLabel(status: ScheduledTaskRunStatus): string {
  return t(`scheduled.status_${status}`);
}

export const RUN_STATUS_CLASS: Partial<Record<ScheduledTaskRunStatus, string>> = {
  succeeded: "bg-green-3 text-green-11",
  warnings: "bg-amber-3 text-amber-11",
  waiting: "bg-amber-3 text-amber-11",
  blocked: "bg-amber-3 text-amber-11",
  paused: "bg-amber-3 text-amber-11",
  interrupted: "bg-amber-3 text-amber-11",
  failed: "bg-red-3 text-red-11",
};

export function indicatorLabel(indicator: Exclude<ScheduledTaskIndicator, null>): string {
  return t(`scheduled.indicator_${indicator}`);
}

const OPERATIONS = new Set(["read", "write", "web", "browser", "shell", "external_directory", "question"]);

export function describeOperation(operation: string): string {
  if (!OPERATIONS.has(operation)) return operation;
  return t(`autonomy.op_${operation === "external_directory" ? "external" : operation}`);
}

/** What a change of permissions adds or takes away, one line each. */
export function describePolicyDelta(delta: ScheduledTaskPolicyDelta): string[] {
  const list = (key: string, entries: string[]) => (entries.length ? [t(key, { list: entries.join(", ") })] : []);
  return [
    ...delta.operations.map(describeOperation),
    ...list("scheduled.policy_commands", delta.allowedCommands),
    ...list("scheduled.policy_folders", delta.allowedDirectories),
    ...list("scheduled.policy_types", delta.artifactTypes),
  ];
}

export function deniedCount(count: number): string {
  return count === 1 ? t("scheduled.denied_one") : t("scheduled.denied_many", { count: formatCount(count) });
}

/** Older batches kept refusals among the warnings; they are only a detail. */
export function resultWarnings(warnings: string[]): string[] {
  return warnings.filter((warning) => warning !== "operation_denied");
}

/** Short form of `operation: target`, for a table row. */
export function describeDenied(entry: string): string {
  const cut = entry.indexOf(": ");
  const operation = cut < 0 ? entry : entry.slice(0, cut);
  const target = cut < 0 ? "" : entry.slice(cut + 2);
  if (!target) return t("scheduled.denied_other", { operation: describeOperation(operation) });
  if (operation === "shell") return t("scheduled.denied_shell", { target });
  if (operation === "write") return t("scheduled.denied_write", { target: target.split(/[\\/]/).pop() ?? target });
  return t("scheduled.denied_target", { operation: describeOperation(operation), target });
}

const KNOWN_ISSUES = new Set([
  "previous_running",
  "skipped_by_person",
  "interrupted",
  "external_blocked",
  "external_consent_required",
  "session_archived",
  "session_missing",
  "server_unavailable",
  "model_removed",
  "quota_exhausted",
  "credential_rejected",
  "policy_blocked",
  "engine_unavailable",
  "stopped",
  "output_limit",
  "file_missing",
  "original_changed",
  "no_files",
  "empty_answer",
  "no_answer",
  "not_moved",
  "returned",
  "source_unavailable",
  "too_many_files",
  "timed_out",
]);

/** Known problems are translated; the others keep the engine's own message. */
export function describeIssue(issue: ScheduledTaskIssue): string {
  if (issue.code.startsWith("repeated:")) {
    return t("scheduled.issue_repeated", { reason: describeIssue({ ...issue, code: issue.code.slice("repeated:".length) }) });
  }
  return KNOWN_ISSUES.has(issue.code) ? t(`scheduled.issue_${issue.code}`) : issue.message;
}

const KNOWN_ERRORS = new Set([
  "scheduled_task_exists",
  "scheduled_task_external_blocked",
  "scheduled_task_external_consent_required",
  "scheduled_task_in_the_past",
  "scheduled_task_same_fallback",
  "scheduled_task_running",
  "scheduled_task_invalid_schedule",
  "scheduled_task_local_only",
  "scheduled_task_child_session",
  "scheduled_task_batch_invalid_source",
  "scheduled_task_batch_not_authorized",
  "scheduled_task_batch_missing",
  "scheduled_task_batch_finished",
  "scheduled_task_batch_no_failures",
  "scheduled_task_scripts_unconfirmed",
]);

export function describeTaskError(error: unknown): string {
  if (error instanceof OpenworkServerError && KNOWN_ERRORS.has(error.code)) return t(`scheduled.error_${error.code}`);
  return error instanceof Error ? error.message : t("app.unknown_error");
}
