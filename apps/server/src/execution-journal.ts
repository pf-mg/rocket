import { appendFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  autonomyExecutionDir,
  autonomyJournalPath,
  autonomyStoragePath,
  sanitizeId,
} from "./autonomy-policy.js";
import type { ExecutionRecord } from "./execution-types.js";

const MAX_STRING = 2_000;
const MAX_ARRAY = 100;
const MAX_DEPTH = 5;
const SENSITIVE_KEY = /(password|passwd|secret|token|api[_-]?key|authorization|cookie|session[_-]?key|credential)/i;

function sanitizeValue(value: unknown, key: string | null, depth: number): unknown {
  if (key && SENSITIVE_KEY.test(key)) return "[redacted]";
  if (depth > MAX_DEPTH) return "[truncated]";
  if (typeof value === "string") {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…[truncated]` : value;
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY).map((entry) => sanitizeValue(entry, null, depth + 1));
  }
  if (typeof value === "object" && value) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, MAX_ARRAY)
        .map(([entryKey, entry]) => [entryKey, sanitizeValue(entry, entryKey, depth + 1)]),
    );
  }
  return String(value);
}

export function sanitizeJournalData(data: unknown): unknown {
  return sanitizeValue(data, null, 0);
}

export interface JournalEntry {
  at: number;
  executionId: string;
  type: string;
  taskId?: string;
  data?: unknown;
}

export class ExecutionJournal {
  readonly path: string;

  constructor(
    private readonly workspaceRoot: string,
    readonly executionId: string,
  ) {
    this.path = autonomyJournalPath(workspaceRoot, executionId);
  }

  async append(type: string, data?: unknown, taskId?: string): Promise<void> {
    const entry: JournalEntry = {
      at: Date.now(),
      executionId: this.executionId,
      type,
      ...(taskId ? { taskId } : {}),
      ...(data === undefined ? {} : { data: sanitizeJournalData(data) }),
    };
    try {
      await mkdir(dirname(this.path), { recursive: true });
      await appendFile(this.path, `${JSON.stringify(entry)}\n`, "utf8");
    } catch {
      // A journal write failure must not abort the batch.
    }
  }

  async read(limit = 500): Promise<JournalEntry[]> {
    try {
      const raw = await readFile(this.path, "utf8");
      const lines = raw.split("\n").filter((line) => line.trim());
      const entries: JournalEntry[] = [];
      for (const line of lines.slice(Math.max(0, lines.length - limit))) {
        try {
          const parsed: unknown = JSON.parse(line);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            entries.push(parsed as JournalEntry);
          }
        } catch {
          // Ignore a partially written or corrupted line; later lines stay useful.
        }
      }
      return entries;
    } catch {
      return [];
    }
  }
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temp, path);
}

export class ExecutionStore {
  constructor(private readonly workspaceRoot: string) {}

  statePath(executionId: string): string {
    return join(autonomyExecutionDir(this.workspaceRoot, executionId), "execution.json");
  }

  async write(record: ExecutionRecord): Promise<void> {
    await writeJsonAtomic(this.statePath(record.id), record);
  }

  async read(executionId: string): Promise<ExecutionRecord | null> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.statePath(executionId), "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      const record = parsed as ExecutionRecord;
      if (record.version !== 1 || typeof record.id !== "string") return null;
      return record;
    } catch {
      return null;
    }
  }

  async list(): Promise<ExecutionRecord[]> {
    let entries: string[] = [];
    try {
      entries = await readdir(autonomyStoragePath(this.workspaceRoot));
    } catch {
      return [];
    }
    const records: ExecutionRecord[] = [];
    for (const entry of entries) {
      if (entry === "policies" || entry === "config.json" || entry.startsWith(".")) continue;
      const record = await this.read(sanitizeId(entry));
      if (record) records.push(record);
    }
    return records.sort((left, right) => right.updatedAt - left.updatedAt);
  }

  async remove(executionId: string): Promise<void> {
    await rm(autonomyExecutionDir(this.workspaceRoot, executionId), { recursive: true, force: true });
  }

  /** Remove finished executions older than retentionDays. Running states are kept. */
  async cleanup(retentionDays: number): Promise<string[]> {
    if (retentionDays <= 0) return [];
    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    const removed: string[] = [];
    for (const record of await this.list()) {
      if (record.status === "running" || record.status === "planning" || record.status === "pending" || record.status === "paused") continue;
      if (record.updatedAt >= cutoff) continue;
      const dir = autonomyExecutionDir(this.workspaceRoot, record.id);
      try {
        const info = await stat(dir);
        if (info.mtimeMs >= cutoff) continue;
      } catch {
        continue;
      }
      await this.remove(record.id);
      removed.push(record.id);
    }
    return removed;
  }
}
