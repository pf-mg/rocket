import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskSettings } from "@openwork/types/scheduled-tasks";

import { sanitizeId } from "../autonomy-policy.js";
import { batchDirectory, BatchRunStore, ProcessedRegistry, registryPath } from "./batch-store.js";

export type StoredRun = ScheduledTaskRun & {
  /** Full answer, kept for "Incluir o último resultado". Never sent in lists. */
  resultText: string | null;
};

export type StoredTask = {
  version: 1;
  task: ScheduledTask;
  /** Every occurrence up to this instant was already handled. */
  cursor: number;
  runs: StoredRun[];
};

export const DEFAULT_SCHEDULED_TASK_SETTINGS: ScheduledTaskSettings = {
  externalProviderPolicy: null,
  providerConcurrency: {},
  locale: "en",
  desktopNotifications: "all",
};

const LOCK_STALE_MS = 2 * 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * One file per task (definition, cursor and history), written to a temporary
 * file and renamed. Task and run change together, so a crash can never leave a
 * started run without its cursor.
 */
export class ScheduledTaskStore {
  private readonly chains = new Map<string, Promise<void>>();
  private readonly owner = `${process.pid}:${randomUUID()}`;

  constructor(readonly directory: string) {}

  private taskPath(id: string): string {
    return join(this.directory, "tasks", `${sanitizeId(id)}.json`);
  }

  private get settingsPath(): string {
    return join(this.directory, "settings.json");
  }

  private get lockPath(): string {
    return join(this.directory, "scheduler.lock");
  }

  private async writeAtomic(path: string, value: unknown): Promise<void> {
    await mkdir(join(path, ".."), { recursive: true });
    const temp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      await rename(temp, path);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** Writes to the same path are applied in order. */
  private enqueue(path: string, operation: () => Promise<void>): Promise<void> {
    const next = (this.chains.get(path) ?? Promise.resolve()).then(operation, operation);
    const settled = next.then(() => undefined, () => undefined);
    this.chains.set(path, settled);
    void settled.then(() => {
      if (this.chains.get(path) === settled) this.chains.delete(path);
    });
    return next;
  }

  async loadTasks(): Promise<StoredTask[]> {
    let names: string[];
    try {
      names = await readdir(join(this.directory, "tasks"));
    } catch {
      return [];
    }
    const tasks: StoredTask[] = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        const parsed: unknown = JSON.parse(await readFile(join(this.directory, "tasks", name), "utf8"));
        if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.task) || !Array.isArray(parsed.runs)) continue;
        if (typeof parsed.task.id !== "string" || typeof parsed.cursor !== "number") continue;
        const entry = parsed as unknown as StoredTask;
        // Tasks saved before batches existed.
        entry.task.batch ??= null;
        for (const run of entry.runs) run.batch ??= null;
        tasks.push(entry);
      } catch {
        // An unreadable file must not take the other tasks down with it.
      }
    }
    return tasks;
  }

  saveTask(entry: StoredTask): Promise<void> {
    const snapshot = structuredClone(entry);
    const path = this.taskPath(entry.task.id);
    return this.enqueue(path, () => this.writeAtomic(path, snapshot));
  }

  removeTask(id: string): Promise<void> {
    const path = this.taskPath(id);
    return this.enqueue(path, () => rm(path, { force: true }));
  }

  batchRun(runId: string): BatchRunStore {
    return new BatchRunStore(batchDirectory(this.directory, runId));
  }

  processedRegistry(taskId: string): ProcessedRegistry {
    return new ProcessedRegistry(registryPath(this.directory, taskId));
  }

  async loadSettings(): Promise<ScheduledTaskSettings> {
    try {
      return normalizeSettings(JSON.parse(await readFile(this.settingsPath, "utf8")), DEFAULT_SCHEDULED_TASK_SETTINGS);
    } catch {
      return { ...DEFAULT_SCHEDULED_TASK_SETTINGS };
    }
  }

  saveSettings(settings: ScheduledTaskSettings): Promise<void> {
    const snapshot = structuredClone(settings);
    return this.enqueue(this.settingsPath, () => this.writeAtomic(this.settingsPath, snapshot));
  }

  /**
   * Two servers on the same profile must not run the same task twice. The owner
   * refreshes the lock on every tick; a dead or silent owner loses it.
   */
  async acquireLock(): Promise<boolean> {
    try {
      const [raw, info] = await Promise.all([readFile(this.lockPath, "utf8"), stat(this.lockPath)]);
      const owner = raw.trim();
      if (owner !== this.owner) {
        const pid = Number(owner.split(":")[0]);
        const alive = Number.isInteger(pid) && pid > 0 && pid !== process.pid && processAlive(pid);
        if (alive && Date.now() - info.mtimeMs < LOCK_STALE_MS) return false;
      }
    } catch {
      // No lock yet.
    }
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.lockPath, this.owner, "utf8");
    return true;
  }

  async releaseLock(): Promise<void> {
    try {
      if ((await readFile(this.lockPath, "utf8")).trim() === this.owner) await rm(this.lockPath, { force: true });
    } catch {
      // Already released.
    }
  }
}

export function normalizeSettings(input: unknown, current: ScheduledTaskSettings): ScheduledTaskSettings {
  const value = isRecord(input) ? input : {};
  const policy = value.externalProviderPolicy;
  const providerConcurrency = isRecord(value.providerConcurrency)
    ? Object.fromEntries(Object.entries(value.providerConcurrency).flatMap(([provider, limit]) =>
        provider.trim() && typeof limit === "number" && Number.isFinite(limit)
          ? [[provider.trim(), Math.min(8, Math.max(1, Math.trunc(limit)))]]
          : []))
    : current.providerConcurrency;
  return {
    externalProviderPolicy: policy === "follow" || policy === "allow" || policy === "block"
      ? policy
      : current.externalProviderPolicy,
    providerConcurrency,
    locale: typeof value.locale === "string" && value.locale.trim() ? value.locale.trim().slice(0, 20) : current.locale,
    desktopNotifications: value.desktopNotifications === "off"
      || value.desktopNotifications === "important"
      || value.desktopNotifications === "all"
      ? value.desktopNotifications
      : current.desktopNotifications,
  };
}
