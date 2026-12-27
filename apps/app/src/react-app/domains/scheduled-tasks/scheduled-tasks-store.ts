import { useMemo } from "react";
import { create } from "zustand";
import type {
  ScheduledTaskList,
  ScheduledTaskProviderUsage,
  ScheduledTaskSettings,
  ScheduledTaskView,
} from "@openwork/types/scheduled-tasks";

import { createOpenworkServerClient, type OpenworkServerClient } from "@/app/lib/openwork-server";
import { resolveOpenworkConnection } from "@/react-app/shell/openwork-connection";

export type TaskEditorRequest = {
  /** Editing keeps the session; otherwise a task is created. */
  task?: ScheduledTaskView;
  workspaceId?: string;
  /** Null creates a new session for the task. */
  sessionId?: string | null;
  prompt?: string;
  model?: { providerID: string; modelID: string; variant?: string | null } | null;
  /** The draft has attachments, which a task cannot carry. */
  droppedAttachments?: boolean;
  onCreated?: (task: ScheduledTaskView) => void;
};

type Connection = { client: OpenworkServerClient; baseUrl: string; token: string; desktop: boolean };

type ScheduledTasksState = {
  /** Null until a server that knows scheduled tasks answers. */
  connection: Connection | null;
  tasks: ScheduledTaskView[];
  settings: ScheduledTaskSettings | null;
  providers: ScheduledTaskProviderUsage[];
  editor: TaskEditorRequest | null;
  openEditor: (request: TaskEditorRequest) => void;
  closeEditor: () => void;
};

export const useScheduledTasksStore = create<ScheduledTasksState>((set) => ({
  connection: null,
  tasks: [],
  settings: null,
  providers: [],
  editor: null,
  openEditor: (editor) => set({ editor }),
  closeEditor: () => set({ editor: null }),
}));

/** Older servers have no such route and other hosts may answer differently. */
function isTaskList(value: unknown): value is ScheduledTaskList {
  return typeof value === "object" && value !== null && Array.isArray(Reflect.get(value, "tasks"));
}

let refreshing: Promise<boolean> | null = null;
let refreshAgain = false;

async function load(): Promise<boolean> {
  const resolved = await resolveOpenworkConnection();
  if (!resolved.normalizedBaseUrl || !resolved.resolvedToken) return false;
  const current = useScheduledTasksStore.getState();
  const connection = current.connection?.baseUrl === resolved.normalizedBaseUrl
    && current.connection.token === resolved.resolvedToken
    ? current.connection
    : {
        client: createOpenworkServerClient({ baseUrl: resolved.normalizedBaseUrl, token: resolved.resolvedToken }),
        baseUrl: resolved.normalizedBaseUrl,
        token: resolved.resolvedToken,
        desktop: resolved.source === "desktop-runtime",
      };
  const list: unknown = await connection.client.listScheduledTasks();
  if (!isTaskList(list)) return true;
  // Unchanged answers keep their references: the sidebar reads this store.
  if (connection === current.connection
    && JSON.stringify([current.tasks, current.settings, current.providers])
      === JSON.stringify([list.tasks, list.settings, list.providers])) return true;
  useScheduledTasksStore.setState({
    connection,
    tasks: list.tasks,
    settings: list.settings,
    providers: list.providers,
  });
  return true;
}

/** Reads the tasks again. Resolves to false while there is no server yet. */
export function refreshScheduledTasks(): Promise<boolean> {
  if (refreshing) {
    // A change made during the read must not be hidden by its older answer.
    refreshAgain = true;
    return refreshing;
  }
  refreshing = (async () => {
    let connected = false;
    do {
      refreshAgain = false;
      connected = await load();
    } while (refreshAgain);
    return connected;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Runs a change on the server and shows its effect right away. */
export async function changeScheduledTasks<T>(change: (client: OpenworkServerClient) => Promise<T>): Promise<T> {
  const connection = useScheduledTasksStore.getState().connection;
  if (!connection) throw new Error("Rocket server is not connected");
  try {
    return await change(connection.client);
  } finally {
    await refreshScheduledTasks().catch(() => undefined);
  }
}

export function scheduledTaskForSession(sessionId: string | null | undefined): ScheduledTaskView | null {
  if (!sessionId) return null;
  return useScheduledTasksStore.getState().tasks.find((task) => task.sessionId === sessionId) ?? null;
}

export function useScheduledTaskForSession(sessionId: string | null | undefined): ScheduledTaskView | null {
  const tasks = useScheduledTasksStore((state) => state.tasks);
  return useMemo(() => tasks.find((task) => task.sessionId === sessionId) ?? null, [sessionId, tasks]);
}

/** Keeps the task in step with its session. The server also checks this at each run. */
export async function followSessionChange(sessionId: string, change: "archived" | "deleted"): Promise<void> {
  const task = scheduledTaskForSession(sessionId);
  if (!task) return;
  if (change === "deleted") {
    await changeScheduledTasks((client) => client.deleteScheduledTask(task.workspaceId, task.id));
  } else if (task.state === "active") {
    await changeScheduledTasks((client) => client.scheduledTaskAction(task.workspaceId, task.id, "pause"));
  }
}

const scheduledRunSessionIds = new Set<string>();
/** Children created since the app opened: id to parent and title. */
const childSessions = new Map<string, { parentID: string; title: string }>();

/**
 * Conversations opened by a scheduled run, and their sub-agents. The task has
 * its own notifications, so these must not raise the ones of a normal chat.
 */
export function noteCreatedSession(session: { id?: string; parentID?: string | null; title?: string | null }): void {
  if (!session.id || !session.parentID) return;
  childSessions.set(session.id, { parentID: session.parentID, title: session.title ?? "" });
  belongsToRun(session.id);
}

/**
 * Asked again whenever it matters: a run started while its task is being saved
 * creates conversations before this app has read the task.
 */
function belongsToRun(sessionId: string): boolean {
  if (scheduledRunSessionIds.has(sessionId)) return true;
  const child = childSessions.get(sessionId);
  if (!child) return false;
  const parent = scheduledTaskForSession(child.parentID);
  if (!belongsToRun(child.parentID) && !(parent && child.title.startsWith(`${parent.name} · `))) return false;
  scheduledRunSessionIds.add(sessionId);
  return true;
}

/**
 * Conversation of one file in a batch. There may be thousands, so the app only
 * follows the ones the person opens: the task itself tells how the batch goes.
 */
export function isBatchItemSession(sessionId: string): boolean {
  if (!childSessions.has(sessionId) || !belongsToRun(sessionId)) return false;
  for (let id: string | undefined = sessionId; id; id = childSessions.get(id)?.parentID) {
    if (scheduledTaskForSession(id)?.batch) return true;
  }
  return false;
}

export function isScheduledRunSession(sessionId: string): boolean {
  return belongsToRun(sessionId)
    || useScheduledTasksStore.getState().tasks.some((task) =>
      task.activeRun?.sessionId === sessionId || task.lastRun?.sessionId === sessionId);
}
