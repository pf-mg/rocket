import { appendFile, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ScheduledTaskBatch, ScheduledTaskBatchItem } from "@openwork/types/scheduled-tasks";

import { sanitizeId } from "../autonomy-policy.js";
import type { BatchFile } from "./batch-files.js";

export type BatchItem = ScheduledTaskBatchItem & {
  path: string;
  bytes: number;
  mtimeMs: number;
  /** Failed because the model or the engine was away, not because of the file. */
  unavailable: boolean;
  /** What the conversation was created with; another access needs another one. */
  access: string | null;
  /** Destination chosen before the move, so a crash can be sorted out. */
  movingTo: string | null;
  /** Revision of the last change, for clients that ask only for news. */
  revision: number;
};

export type BatchManifest = {
  version: 1;
  runId: string;
  taskId: string;
  batch: ScheduledTaskBatch;
  outputDirectory: string;
  files: BatchFile[];
};

function newItem(file: BatchFile, index: number): BatchItem {
  return {
    ...file,
    index,
    status: "pending",
    attempts: 0,
    model: null,
    sessionId: null,
    preview: null,
    files: [],
    warnings: [],
    blockedOperations: [],
    denials: [],
    error: null,
    startedAt: null,
    finishedAt: null,
    movedTo: null,
    unavailable: false,
    access: null,
    movingTo: null,
    revision: 0,
  };
}

export function publicItem(item: BatchItem): ScheduledTaskBatchItem {
  const { path: _path, bytes: _bytes, mtimeMs: _mtime, unavailable: _unavailable, access: _access, movingTo: _moving, revision: _revision, ...rest } = item;
  return rest;
}

function parseLines(raw: string): unknown[] {
  return raw.split("\n").flatMap((line) => {
    if (!line) return [];
    try {
      return [JSON.parse(line) as unknown];
    } catch {
      // The last line may have been cut by a crash.
      return [];
    }
  });
}

/** Appends whole lines in order. `durable` waits for the disk. */
class LineLog {
  private chain: Promise<void> = Promise.resolve();
  private prepared = false;

  constructor(readonly path: string) {}

  append(value: unknown, durable = false): Promise<void> {
    const line = `${JSON.stringify(value)}\n`;
    const next = this.chain.then(() => this.write(line, durable));
    this.chain = next.catch(() => undefined);
    return next;
  }

  async read(): Promise<unknown[]> {
    await this.chain;
    return parseLines(await readFile(this.path, "utf8").catch(() => ""));
  }

  settled(): Promise<void> {
    return this.chain;
  }

  private async write(line: string, durable: boolean): Promise<void> {
    if (!this.prepared) {
      await mkdir(join(this.path, ".."), { recursive: true });
      const raw = await readFile(this.path, "utf8").catch(() => "");
      if (raw && !raw.endsWith("\n")) await appendFile(this.path, "\n", "utf8");
      this.prepared = true;
    }
    if (!durable) return await appendFile(this.path, line, { encoding: "utf8", mode: 0o600 });
    const handle = await open(this.path, "a", 0o600);
    try {
      await handle.appendFile(line, "utf8");
      await handle.datasync();
    } finally {
      await handle.close();
    }
  }
}

/**
 * State of one batch run: the list of files, written once, and a log with one
 * line per change of one item. Finishing a file never rewrites the others.
 */
export class BatchRunStore {
  private readonly log: LineLog;

  constructor(readonly directory: string) {
    this.log = new LineLog(join(directory, "items.jsonl"));
  }

  async create(manifest: BatchManifest): Promise<BatchItem[]> {
    await mkdir(join(this.directory, "answers"), { recursive: true });
    const path = join(this.directory, "manifest.json");
    const temp = `${path}.tmp`;
    await writeFile(temp, JSON.stringify(manifest), { encoding: "utf8", mode: 0o600 });
    await rename(temp, path);
    return manifest.files.map(newItem);
  }

  async load(): Promise<{ manifest: BatchManifest; items: BatchItem[]; revision: number } | null> {
    let manifest: BatchManifest;
    try {
      manifest = JSON.parse(await readFile(join(this.directory, "manifest.json"), "utf8")) as BatchManifest;
      if (manifest.version !== 1 || !Array.isArray(manifest.files)) return null;
    } catch {
      return null;
    }
    const items = manifest.files.map(newItem);
    let revision = 0;
    for (const entry of await this.log.read()) {
      const change = entry as Partial<BatchItem> & { index: number };
      const item = items[change?.index];
      if (!item) continue;
      revision += 1;
      Object.assign(item, change, { revision });
    }
    return { manifest, items, revision };
  }

  /** `path` and `name` never change, so the log does not repeat them. */
  save(item: BatchItem, durable = false): Promise<void> {
    const { path: _path, name: _name, revision: _revision, ...change } = item;
    return this.log.append(change, durable);
  }

  private answerPath(index: number): string {
    return join(this.directory, "answers", `${index}.txt`);
  }

  async saveAnswer(index: number, text: string): Promise<void> {
    await writeFile(this.answerPath(index), text, { encoding: "utf8", mode: 0o600 });
  }

  async readAnswer(index: number): Promise<string | null> {
    return await readFile(this.answerPath(index), "utf8").catch(() => null);
  }

  /**
   * Remembers the spreadsheet Rocket wrote. The one from before a retry is out
   * of date and gives way to the new one, unless the person changed it.
   */
  async rememberCsv(path: string): Promise<void> {
    const { size, mtimeMs } = await stat(path);
    await writeFile(join(this.directory, "csv.json"), JSON.stringify({ path, size, mtimeMs }), { encoding: "utf8", mode: 0o600 });
  }

  async discardCsv(): Promise<void> {
    try {
      const known = JSON.parse(await readFile(join(this.directory, "csv.json"), "utf8")) as { path: string; size: number; mtimeMs: number };
      const info = await stat(known.path);
      if (info.size === known.size && info.mtimeMs === known.mtimeMs) await rm(known.path);
    } catch {
      // No previous spreadsheet, or one that is open in another program.
    }
  }

  settled(): Promise<void> {
    return this.log.settled();
  }

  async remove(): Promise<void> {
    await this.log.settled();
    await rm(this.directory, { recursive: true, force: true });
  }
}

/** A file that came back from another volume keeps its date only this closely. */
export const SAME_TIME_MS = 2;

type ProcessedEntry = { path: string; bytes: number; mtimeMs: number };

/** What each recurring batch has already processed, by path, size and date. */
export class ProcessedRegistry {
  private entries: Map<string, ProcessedEntry> | null = null;
  private readonly log: LineLog;

  constructor(path: string) {
    this.log = new LineLog(path);
  }

  private async load(): Promise<Map<string, ProcessedEntry>> {
    if (!this.entries) {
      const entries = new Map<string, ProcessedEntry>();
      for (const value of await this.log.read()) {
        const entry = value as ProcessedEntry;
        if (typeof entry?.path === "string") entries.set(entry.path, entry);
      }
      this.entries ??= entries;
    }
    return this.entries;
  }

  async isNew(file: ProcessedEntry): Promise<boolean> {
    const known = (await this.load()).get(file.path);
    return !known || known.bytes !== file.bytes || Math.abs(known.mtimeMs - file.mtimeMs) >= SAME_TIME_MS;
  }

  async add(file: ProcessedEntry): Promise<void> {
    const entry = { path: file.path, bytes: file.bytes, mtimeMs: file.mtimeMs };
    (await this.load()).set(entry.path, entry);
    await this.log.append(entry, true);
  }

  async remove(): Promise<void> {
    await this.log.settled();
    await rm(this.log.path, { force: true });
  }
}

export function batchDirectory(root: string, runId: string): string {
  return join(root, "batches", sanitizeId(runId));
}

export function registryPath(root: string, taskId: string): string {
  return join(root, "processed", `${sanitizeId(taskId)}.jsonl`);
}
