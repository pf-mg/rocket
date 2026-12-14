import { useSyncExternalStore } from "react";

import type { OpenworkAutonomyMode } from "@/app/lib/openwork-server";

/**
 * Per-session autonomy mode selected in the composer.
 *
 * `byWorkspace` is the mode chosen before a session exists (new-task hero);
 * once the session is created the composer claims it into `bySession`.
 * Persisting locally keeps the choice across navigation and reloads. The
 * server policy file is still reapplied whenever the composer mounts.
 */
const STORAGE_KEY = "openwork.sessionAutonomy.v1";

type Snapshot = {
  version: 1;
  bySession: Record<string, OpenworkAutonomyMode>;
  byWorkspace: Record<string, OpenworkAutonomyMode>;
};

const EMPTY: Snapshot = { version: 1, bySession: {}, byWorkspace: {} };
const listeners = new Set<() => void>();
let snapshot: Snapshot = load();

function isMode(value: unknown): value is OpenworkAutonomyMode {
  return value === "supervised" || value === "semi" || value === "fully";
}

function sanitizeMap(value: unknown): Record<string, OpenworkAutonomyMode> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, OpenworkAutonomyMode> = {};
  for (const [key, mode] of Object.entries(value as Record<string, unknown>)) {
    if (key && isMode(mode)) result[key] = mode;
  }
  return result;
}

function load(): Snapshot {
  if (typeof window === "undefined") return EMPTY;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return EMPTY;
    const record = parsed as Record<string, unknown>;
    return {
      version: 1,
      bySession: sanitizeMap(record.bySession),
      byWorkspace: sanitizeMap(record.byWorkspace),
    };
  } catch {
    return EMPTY;
  }
}

function persist(next: Snapshot) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Local persistence is a convenience; the server policy remains authoritative.
  }
}

function publish(next: Snapshot) {
  snapshot = next;
  persist(next);
  for (const listener of listeners) listener();
}

function sessionKey(workspaceId: string, sessionId: string): string {
  return `${workspaceId}::${sessionId}`;
}

export function getSessionAutonomySnapshot(): Snapshot {
  return snapshot;
}

export function subscribeSessionAutonomy(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function effectiveAutonomyMode(
  workspaceId: string,
  sessionId: string | null | undefined,
  fallback: OpenworkAutonomyMode,
): OpenworkAutonomyMode {
  if (sessionId) {
    const selected = snapshot.bySession[sessionKey(workspaceId, sessionId)];
    if (selected) return selected;
  }
  return snapshot.byWorkspace[workspaceId] ?? fallback;
}

/** Mode explicitly chosen before the session existed, if any. */
export function pendingAutonomyMode(workspaceId: string): OpenworkAutonomyMode | undefined {
  return snapshot.byWorkspace[workspaceId];
}

export function useEffectiveAutonomyMode(
  workspaceId: string,
  sessionId: string | null | undefined,
  fallback: OpenworkAutonomyMode,
): OpenworkAutonomyMode {
  const current = useSyncExternalStore(
    subscribeSessionAutonomy,
    getSessionAutonomySnapshot,
    getSessionAutonomySnapshot,
  );
  if (sessionId) {
    const selected = current.bySession[sessionKey(workspaceId, sessionId)];
    if (selected) return selected;
  }
  return current.byWorkspace[workspaceId] ?? fallback;
}

export function setAutonomyMode(
  workspaceId: string,
  sessionId: string | null | undefined,
  mode: OpenworkAutonomyMode,
): void {
  if (!workspaceId) return;
  if (sessionId) {
    const key = sessionKey(workspaceId, sessionId);
    if (snapshot.bySession[key] === mode) return;
    publish({ ...snapshot, bySession: { ...snapshot.bySession, [key]: mode } });
    return;
  }
  if (snapshot.byWorkspace[workspaceId] === mode) return;
  publish({ ...snapshot, byWorkspace: { ...snapshot.byWorkspace, [workspaceId]: mode } });
}

/** Move a mode chosen before session creation into the new session. */
export function claimPendingAutonomyMode(workspaceId: string, sessionId: string): void {
  if (!workspaceId || !sessionId) return;
  const pending = snapshot.byWorkspace[workspaceId];
  if (!pending) return;
  const key = sessionKey(workspaceId, sessionId);
  if (snapshot.bySession[key]) return;
  const { [workspaceId]: _claimed, ...remainingWorkspaceModes } = snapshot.byWorkspace;
  publish({
    ...snapshot,
    byWorkspace: remainingWorkspaceModes,
    bySession: { ...snapshot.bySession, [key]: pending },
  });
}
