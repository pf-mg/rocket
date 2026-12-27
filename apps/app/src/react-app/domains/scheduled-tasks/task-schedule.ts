import type { ScheduledTaskRun, ScheduledTaskSchedule, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

const HOUR_MS = 60 * 60 * 1000;
const TONIGHT_HOUR = 20;

export type ScheduleKind = ScheduledTaskSchedule["kind"];

/** What the person fills in the "When?" step. */
export type ScheduleForm = {
  /** `now` starts on saving and exists only for batches of files. */
  kind: ScheduleKind | "now";
  /** `datetime-local` value, in this computer's timezone. */
  at: string;
  /** `time` value, in `timezone`. */
  time: string;
  daysOfWeek: number[];
  timezone: string;
};

export function localTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

const pad = (value: number) => String(value).padStart(2, "0");

export function toDateTimeInput(value: number): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDateTimeInput(value: string): number | null {
  const time = value ? new Date(value).getTime() : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

export function defaultScheduleForm(now: number): ScheduleForm {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return {
    kind: "daily",
    at: toDateTimeInput(tomorrow.getTime()),
    time: "09:00",
    daysOfWeek: [1, 2, 3, 4, 5],
    timezone: localTimezone(),
  };
}

export function scheduleToForm(schedule: ScheduledTaskSchedule, now: number): ScheduleForm {
  const form = { ...defaultScheduleForm(now), kind: schedule.kind, timezone: schedule.timezone };
  if (schedule.kind === "once") return { ...form, at: toDateTimeInput(schedule.at) };
  return {
    ...form,
    time: `${pad(schedule.hour)}:${pad(schedule.minute)}`,
    ...(schedule.kind === "weekly" ? { daysOfWeek: [...schedule.daysOfWeek] } : {}),
  };
}

/** Null while the form cannot produce a valid schedule. */
export function formToSchedule(form: ScheduleForm): ScheduledTaskSchedule | null {
  if (form.kind === "now") return { kind: "once", timezone: localTimezone(), at: 0 };
  if (form.kind === "once") {
    const at = fromDateTimeInput(form.at);
    return at === null ? null : { kind: "once", timezone: form.timezone, at };
  }
  const match = /^(\d{2}):(\d{2})/.exec(form.time);
  if (!match) return null;
  const clock = { timezone: form.timezone, hour: Number(match[1]), minute: Number(match[2]) };
  if (form.kind === "daily") return { kind: "daily", ...clock };
  if (form.daysOfWeek.length === 0) return null;
  return { kind: "weekly", ...clock, daysOfWeek: [...form.daysOfWeek].sort((left, right) => left - right) };
}

export function postponeInOneHour(now: number): number {
  return now + HOUR_MS;
}

/** Tonight at 20:00, or null when that is already (almost) here. */
export function postponeTonight(now: number): number | null {
  const tonight = new Date(now);
  tonight.setHours(TONIGHT_HOUR, 0, 0, 0);
  return tonight.getTime() - now > HOUR_MS / 2 ? tonight.getTime() : null;
}

/** Identifies the questions on screen, so a dismissed notice returns only for new ones. */
export function pendingKey(task: Pick<ScheduledTaskView, "id" | "pending">): string {
  return `${task.id}:${task.pending?.scheduledFor ?? 0}:${task.pending?.kind ?? ""}`;
}

/** A paused batch is not running: it waits for the person like a missed time. */
export function isRunning(task: { activeRun: Pick<ScheduledTaskRun, "status"> | null }): boolean {
  return task.activeRun !== null && task.activeRun.status !== "paused";
}

/** Tasks waiting for the person to decide about a time that did not run. */
export function tasksAwaitingDecision<T extends Pick<ScheduledTaskView, "pending" | "state" | "activeRun">>(tasks: readonly T[]): T[] {
  return tasks
    .filter((task) => task.pending && task.pending.postponedUntil === null && !isRunning(task))
    .sort((left, right) => left.pending!.scheduledFor - right.pending!.scheduledFor);
}

/** First line of the prompt, short enough for a title. */
export function taskNameFromPrompt(prompt: string): string {
  const line = prompt.split(/\r?\n/).map((entry) => entry.trim()).find(Boolean) ?? "";
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}
