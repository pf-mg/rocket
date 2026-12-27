import type { ScheduledTaskSettings } from "@openwork/types/scheduled-tasks";

import type { ScheduledTaskEvent } from "./scheduler.js";

export type ScheduledTaskNotification = { title: string; body: string };

/** Text of the system notification, or null when the person asked not to see it. */
export function scheduledTaskNotification(
  event: ScheduledTaskEvent,
  settings: ScheduledTaskSettings,
): ScheduledTaskNotification | null {
  if (settings.desktopNotifications === "off") return null;
  const onlyProblems = event.task.notifications === "failures" || settings.desktopNotifications === "important";
  if (event.type === "finished" && onlyProblems) return null;
  const portuguese = settings.locale.toLowerCase().startsWith("pt");
  const title = event.type === "finished"
    ? portuguese ? "Tarefa concluída" : "Task finished"
    : event.type === "failed"
      ? portuguese ? "A tarefa falhou" : "Task failed"
      : portuguese ? "A tarefa precisa de você" : "Task needs you";
  const { batch } = event.run;
  if (!batch) return { title, body: event.task.name };
  const number = new Intl.NumberFormat(settings.locale);
  const missed = batch.failed + batch.blocked;
  const progress = portuguese
    ? `${number.format(batch.done)} de ${number.format(batch.total)} arquivos${missed ? `, ${number.format(missed)} sem resultado` : ""}`
    : `${number.format(batch.done)} of ${number.format(batch.total)} files${missed ? `, ${number.format(missed)} without a result` : ""}`;
  return { title, body: `${event.task.name}: ${progress}` };
}
