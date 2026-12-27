import type {
  ScheduledTaskIndicator,
  ScheduledTaskIssue,
  ScheduledTaskModel,
  ScheduledTaskOrigin,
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

export function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`;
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

export function indicatorLabel(indicator: Exclude<ScheduledTaskIndicator, null>): string {
  return t(`scheduled.indicator_${indicator}`);
}

const OPERATIONS = new Set(["read", "write", "web", "browser", "shell", "external_directory", "question"]);

export function describeOperation(operation: string): string {
  if (!OPERATIONS.has(operation)) return operation;
  return t(`autonomy.op_${operation === "external_directory" ? "external" : operation}`);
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
]);

/** Known problems are translated; the others keep the engine's own message. */
export function describeIssue(issue: ScheduledTaskIssue): string {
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
]);

export function describeTaskError(error: unknown): string {
  if (error instanceof OpenworkServerError && KNOWN_ERRORS.has(error.code)) return t(`scheduled.error_${error.code}`);
  return error instanceof Error ? error.message : t("app.unknown_error");
}
