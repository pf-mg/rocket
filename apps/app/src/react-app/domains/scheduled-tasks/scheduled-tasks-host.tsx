/** @jsxImportSource react */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { AlarmClock, X } from "lucide-react";
import type { ScheduledTaskSettings } from "@openwork/types/scheduled-tasks";

import { Button } from "@/components/ui/button";
import { currentLocale, t } from "@/i18n";
import { useInferencePolicyStore } from "@/react-app/domains/settings/inference-policy-store";
import { useLocal } from "@/react-app/kernel/local-provider";
import { workspaceSessionRoute } from "@/react-app/shell/workspace-routes";
import { changeScheduledTasks, refreshScheduledTasks, useScheduledTasksStore } from "./scheduled-tasks-store";
import { PendingActions, pendingText } from "./task-actions";
import { TaskEditorDialog } from "./task-editor-dialog";
import { nextPollDelay, trackDueTime } from "./task-polling";
import { pendingKey, tasksAwaitingDecision } from "./task-schedule";

/** Follows the local scheduler and hosts what may appear over any screen. */
export function ScheduledTasksHost() {
  const navigate = useNavigate();
  useTaskPolling();
  useSettingsSync();
  return (
    <>
      <LateTasksNotice />
      <TaskEditorDialog onOpenSession={(workspaceId, sessionId) => navigate(workspaceSessionRoute(workspaceId, sessionId))} />
    </>
  );
}

function useTaskPolling() {
  useEffect(() => {
    let stopped = false;
    let connected = false;
    let reading = false;
    let dueAt: number | null = null;
    let timer: number | undefined;
    const arm = () => {
      window.clearTimeout(timer);
      if (stopped || reading) return;
      const { tasks } = useScheduledTasksStore.getState();
      const now = Date.now();
      dueAt = trackDueTime(tasks, dueAt, now);
      timer = window.setTimeout(read, nextPollDelay({ connected, tasks, dueAt, now }));
    };
    const read = async () => {
      window.clearTimeout(timer);
      reading = true;
      // False while the local server is starting; an error may be an older server.
      connected = await refreshScheduledTasks().catch(() => true);
      reading = false;
      arm();
    };
    void read();
    // A change made elsewhere, such as "Run now", also sets the pace.
    const unsubscribe = useScheduledTasksStore.subscribe((state, previous) => {
      if (state.tasks !== previous.tasks) arm();
    });
    const onFocus = () => void read();
    window.addEventListener("focus", onFocus);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, []);
}

/**
 * The server runs tasks with nobody at the screen, so it needs the choices that
 * live in this interface. Only the desktop app of this computer may set them.
 */
function useSettingsSync() {
  const desktop = useScheduledTasksStore((state) => state.connection?.desktop === true);
  const settings = useScheduledTasksStore((state) => state.settings);
  const externalProviderPolicy = useInferencePolicyStore((state) => state.externalProviderPolicy);
  const { prefs } = useLocal();
  const locale = currentLocale();
  const desktopNotifications = prefs.desktopNotifications;

  useEffect(() => {
    if (!desktop || !settings) return;
    const wanted: Partial<ScheduledTaskSettings> = { externalProviderPolicy, locale, desktopNotifications };
    if (Object.entries(wanted).every(([key, value]) => Reflect.get(settings, key) === value)) return;
    void changeScheduledTasks((client) => client.updateScheduledTaskSettings(wanted)).catch(() => undefined);
  }, [desktop, desktopNotifications, externalProviderPolicy, locale, settings]);
}

/** One notice, never blocking, with every time that was missed or interrupted. */
function LateTasksNotice() {
  const tasks = useScheduledTasksStore((state) => state.tasks);
  const waiting = useMemo(() => tasksAwaitingDecision(tasks), [tasks]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  if (!waiting.some((task) => !dismissed.has(pendingKey(task)))) return null;

  return (
    <aside
      role="status"
      aria-label={t("scheduled.late_title")}
      className="fixed inset-x-3 top-14 z-40 flex max-h-[min(60vh,480px)] flex-col rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl sm:left-auto sm:right-16 sm:w-[420px]"
      data-late-tasks-notice
    >
      <header className="flex items-start gap-2.5 p-4 pb-2">
        <AlarmClock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-11" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">{t("scheduled.late_title")}</h2>
          <p className="text-xs text-muted-foreground">{t("scheduled.late_description")}</p>
        </div>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t("scheduled.decide_later")}
          title={t("scheduled.decide_later")}
          onClick={() => setDismissed(new Set(waiting.map(pendingKey)))}
        >
          <X />
        </Button>
      </header>
      <ul className="min-h-0 divide-y divide-border overflow-y-auto px-4 pb-3">
        {waiting.map((task) => (
          <li key={task.id} className="space-y-2 py-2.5" data-late-task={task.id}>
            <div>
              <p className="truncate text-[13px] font-medium">{task.name}</p>
              <p className="text-xs text-muted-foreground">{pendingText(task)}</p>
            </div>
            <PendingActions task={task} />
          </li>
        ))}
      </ul>
    </aside>
  );
}
