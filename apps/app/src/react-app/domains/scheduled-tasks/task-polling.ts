import type { ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { isRunning } from "./task-schedule";

const ACTIVE_POLL_MS = 1_000;
const IDLE_POLL_MS = 8_000;
/** The server starts a run some milliseconds after its time. */
const START_MARGIN_MS = 250;
/** The server looks for due tasks at least every 15 seconds. */
const START_WINDOW_MS = 20_000;

type PolledTask = Pick<ScheduledTaskView, "activeRun" | "nextRunAt">;

/** Earliest run ahead. A time that just passed is kept until its run had the chance to start. */
export function trackDueTime(tasks: readonly PolledTask[], previous: number | null, now: number): number | null {
  if (previous !== null && now >= previous && now - previous < START_WINDOW_MS) return previous;
  const times = tasks.flatMap((task) => task.nextRunAt === null ? [] : [task.nextRunAt]);
  return times.length > 0 ? Math.min(...times) : null;
}

/**
 * How long to wait before reading the tasks again. A run may last less than the
 * idle interval, so the next reading is set for the time it starts.
 */
export function nextPollDelay(input: {
  connected: boolean;
  tasks: readonly PolledTask[];
  dueAt: number | null;
  now: number;
}): number {
  if (!input.connected || input.tasks.some(isRunning)) return ACTIVE_POLL_MS;
  if (input.dueAt === null) return IDLE_POLL_MS;
  const wait = input.dueAt - input.now;
  if (wait > 0) return Math.min(IDLE_POLL_MS, wait + START_MARGIN_MS);
  return -wait < START_WINDOW_MS ? ACTIVE_POLL_MS : IDLE_POLL_MS;
}
