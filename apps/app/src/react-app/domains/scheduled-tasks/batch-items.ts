import { useEffect, useRef, useState } from "react";
import type { ScheduledTaskBatchItem, ScheduledTaskBatchItems, ScheduledTaskRun } from "@openwork/types/scheduled-tasks";

import { useScheduledTasksStore } from "./scheduled-tasks-store";

const POLL_MS = 1_000;

export type BatchFilter = "all" | "done" | "failed" | "blocked" | "remaining";

export function matchesFilter(item: Pick<ScheduledTaskBatchItem, "status">, filter: BatchFilter): boolean {
  if (filter === "all") return true;
  if (filter === "remaining") return item.status === "pending" || item.status === "running" || item.status === "waiting";
  return item.status === filter;
}

/** Applies the news to the list; only what changed gets a new reference. */
export function mergeBatchItems(
  current: readonly ScheduledTaskBatchItem[],
  changes: readonly ScheduledTaskBatchItem[],
): readonly ScheduledTaskBatchItem[] {
  if (changes.length === 0) return current;
  const next = [...current];
  for (const item of changes) next[item.index] = item;
  return next;
}

/** Files of one batch. After the first reading, asks only for what changed. */
export function useBatchItems(input: {
  workspaceId: string;
  taskId: string;
  run: Pick<ScheduledTaskRun, "id" | "status" | "batch">;
  open: boolean;
}): { items: readonly ScheduledTaskBatchItem[]; loaded: boolean } {
  const { workspaceId, taskId, run, open } = input;
  const connection = useScheduledTasksStore((state) => state.connection);
  const [state, setState] = useState<{ items: readonly ScheduledTaskBatchItem[]; loaded: boolean }>({ items: [], loaded: false });
  const revision = useRef(0);
  const running = run.status === "queued" || run.status === "running" || run.status === "waiting" || (run.batch?.running ?? 0) > 0;
  // A finished batch is read again when a retry or a return changes it.
  const version = [run.status, run.batch?.done, run.batch?.remaining, run.batch?.moved].join(":");

  useEffect(() => {
    if (!open || !connection) return;
    let stopped = false;
    let timer: number | undefined;
    const read = async () => {
      try {
        const changes: ScheduledTaskBatchItems = await connection.client.listScheduledBatchItems(workspaceId, taskId, run.id, revision.current);
        if (stopped) return;
        // The server started again and counts from its own file.
        const restarted = changes.revision < revision.current;
        if (restarted) {
          revision.current = 0;
          timer = window.setTimeout(read, 0);
          return;
        }
        const first = revision.current === 0;
        revision.current = changes.revision;
        setState((current) => first
          ? { items: changes.items, loaded: true }
          : changes.items.length ? { items: mergeBatchItems(current.items, changes.items), loaded: true } : current);
      } catch {
        // The next reading tries again.
      }
      if (!stopped && running) timer = window.setTimeout(read, POLL_MS);
    };
    void read();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // While running, the timer sets the pace instead of each new count.
  }, [connection, open, run.id, running, running ? "" : version, taskId, workspaceId]);

  return state;
}
