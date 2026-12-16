import { dirname, join } from "node:path";
import { mkdir } from "node:fs/promises";
import { openRuntimeSqliteDatabase, type RuntimeSqliteDatabase } from "../runtime-db.js";
import type { RagChunkLocator, RagSearchHit } from "./types.js";

type SqlValue = string | number | bigint | null | Uint8Array;
type Statement = {
  run: (...params: SqlValue[]) => unknown;
  get: (...params: SqlValue[]) => Record<string, unknown> | undefined;
  all: (...params: SqlValue[]) => Record<string, unknown>[];
};

function asStatement(sqlite: RuntimeSqliteDatabase["sqlite"], sql: string): Statement {
  return (sqlite as unknown as { prepare: (query: string) => Statement }).prepare(sql);
}

function exec(sqlite: RuntimeSqliteDatabase["sqlite"], sql: string): void {
  (sqlite as unknown as { exec: (query: string) => void }).exec(sql);
}

export type RagFileRecord = {
  path: string;
  parentPath: string | null;
  size: number;
  mtimeMs: number;
  sha256: string;
  status: "pending" | "indexing" | "indexed" | "skipped" | "error";
  error: string | null;
  chunksCount: number;
  updatedAt: number;
};

export type RagChunkInput = {
  path: string;
  ordinal: number;
  text: string;
  locator: RagChunkLocator | null;
  embedding: Float32Array;
};

function float32ToBytes(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength).slice();
}

function bytesToFloat32(value: unknown): Float32Array {
  if (value instanceof Uint8Array) {
    const bytes = value;
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return new Float32Array(copy);
  }
  if (value instanceof ArrayBuffer) return new Float32Array(value.slice(0));
  return new Float32Array(0);
}

function parseLocator(value: unknown): RagChunkLocator | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = JSON.parse(value) as RagChunkLocator;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export class RagStore {
  private readonly sqlite: RuntimeSqliteDatabase["sqlite"];
  private readonly db: RuntimeSqliteDatabase;
  private closed = false;

  private constructor(db: RuntimeSqliteDatabase) {
    this.db = db;
    this.sqlite = db.sqlite;
  }

  static async open(path: string): Promise<RagStore> {
    await mkdir(dirname(path), { recursive: true });
    const db = await openRuntimeSqliteDatabase(path);
    const store = new RagStore(db);
    store.init();
    return store;
  }

  private init(): void {
    exec(this.sqlite, "PRAGMA journal_mode = DELETE");
    exec(this.sqlite, "PRAGMA synchronous = NORMAL");
    exec(this.sqlite, "PRAGMA busy_timeout = 5000");
    exec(this.sqlite, `
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS files (
        path TEXT PRIMARY KEY,
        parent_path TEXT,
        size INTEGER NOT NULL DEFAULT 0,
        mtime_ms INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        chunks_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        text TEXT NOT NULL,
        locator TEXT,
        embedding BLOB NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chunks_path_idx ON chunks(path);
      CREATE INDEX IF NOT EXISTS files_parent_idx ON files(parent_path);
    `);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.close();
    } catch {
      // ignore close failures
    }
  }

  private transaction<T>(work: () => T): T {
    exec(this.sqlite, "BEGIN IMMEDIATE");
    try {
      const result = work();
      exec(this.sqlite, "COMMIT");
      return result;
    } catch (error) {
      try {
        exec(this.sqlite, "ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw error;
    }
  }

  getMeta(key: string): string | null {
    const row = asStatement(this.sqlite, "SELECT value FROM meta WHERE key = ?").get(key);
    return typeof row?.value === "string" ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    asStatement(this.sqlite, "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  getFile(path: string): RagFileRecord | null {
    const row = asStatement(this.sqlite, "SELECT * FROM files WHERE path = ?").get(path);
    return row ? this.toFileRecord(row) : null;
  }

  listFiles(): RagFileRecord[] {
    const rows = asStatement(this.sqlite, "SELECT * FROM files ORDER BY path").all();
    return rows.map((row) => this.toFileRecord(row));
  }

  private toFileRecord(row: Record<string, unknown>): RagFileRecord {
    return {
      path: String(row.path ?? ""),
      parentPath: typeof row.parent_path === "string" ? row.parent_path : null,
      size: Number(row.size ?? 0),
      mtimeMs: Number(row.mtime_ms ?? 0),
      sha256: String(row.sha256 ?? ""),
      status: String(row.status ?? "pending") as RagFileRecord["status"],
      error: typeof row.error === "string" ? row.error : null,
      chunksCount: Number(row.chunks_count ?? 0),
      updatedAt: Number(row.updated_at ?? 0),
    };
  }

  deletePath(path: string): void {
    this.transaction(() => {
      asStatement(this.sqlite, "DELETE FROM chunks WHERE path = ?").run(path);
      asStatement(this.sqlite, "DELETE FROM files WHERE path = ?").run(path);
    });
  }

  deleteSource(sourcePath: string): void {
    this.transaction(() => {
      const pattern = `${escapeLike(sourcePath)}!%`;
      asStatement(this.sqlite, "DELETE FROM chunks WHERE path = ? OR path LIKE ? ESCAPE '\\'").run(sourcePath, pattern);
      asStatement(this.sqlite, "DELETE FROM files WHERE path = ? OR parent_path = ?").run(sourcePath, sourcePath);
    });
  }

  replacePart(input: {
    path: string;
    parentPath: string | null;
    size: number;
    mtimeMs: number;
    sha256: string;
    chunks: RagChunkInput[];
    skippedReason?: string;
  }): void {
    const now = Date.now();
    this.transaction(() => {
      asStatement(this.sqlite, "DELETE FROM chunks WHERE path = ?").run(input.path);
      const insertChunk = asStatement(
        this.sqlite,
        "INSERT INTO chunks (path, ordinal, text, locator, embedding, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      );
      for (const chunk of input.chunks) {
        insertChunk.run(
          input.path,
          chunk.ordinal,
          chunk.text,
          chunk.locator ? JSON.stringify(chunk.locator) : null,
          float32ToBytes(chunk.embedding),
          now,
        );
      }
      const status = input.skippedReason ? "skipped" : "indexed";
      const error = input.skippedReason ?? null;
      asStatement(
        this.sqlite,
        `INSERT INTO files (path, parent_path, size, mtime_ms, sha256, status, error, chunks_count, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           parent_path = excluded.parent_path,
           size = excluded.size,
           mtime_ms = excluded.mtime_ms,
           sha256 = excluded.sha256,
           status = excluded.status,
           error = excluded.error,
           chunks_count = excluded.chunks_count,
           updated_at = excluded.updated_at`,
      ).run(
        input.path,
        input.parentPath,
        input.size,
        input.mtimeMs,
        input.sha256,
        status,
        error,
        input.chunks.length,
        now,
      );
    });
  }

  markFile(input: {
    path: string;
    parentPath?: string | null;
    size?: number;
    mtimeMs?: number;
    sha256?: string;
    status: RagFileRecord["status"];
    error?: string | null;
  }): void {
    const now = Date.now();
    asStatement(
      this.sqlite,
      `INSERT INTO files (path, parent_path, size, mtime_ms, sha256, status, error, chunks_count, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(path) DO UPDATE SET
         status = excluded.status,
         error = excluded.error,
         size = CASE WHEN excluded.size > 0 THEN excluded.size ELSE files.size END,
         mtime_ms = CASE WHEN excluded.mtime_ms > 0 THEN excluded.mtime_ms ELSE files.mtime_ms END,
         sha256 = CASE WHEN excluded.sha256 <> '' THEN excluded.sha256 ELSE files.sha256 END,
         updated_at = excluded.updated_at`,
    ).run(
      input.path,
      input.parentPath ?? null,
      input.size ?? 0,
      input.mtimeMs ?? 0,
      input.sha256 ?? "",
      input.status,
      input.error ?? null,
      now,
    );
  }

  clearAll(): void {
    this.transaction(() => {
      exec(this.sqlite, "DELETE FROM chunks; DELETE FROM files;");
    });
  }

  counts(): { files: number; chunks: number; failed: number; skipped: number; indexed: number } {
    const files = asStatement(this.sqlite, "SELECT COUNT(*) AS n FROM files").get();
    const chunks = asStatement(this.sqlite, "SELECT COUNT(*) AS n FROM chunks").get();
    const failed = asStatement(this.sqlite, "SELECT COUNT(*) AS n FROM files WHERE status = 'error'").get();
    const skipped = asStatement(this.sqlite, "SELECT COUNT(*) AS n FROM files WHERE status = 'skipped'").get();
    const indexed = asStatement(this.sqlite, "SELECT COUNT(*) AS n FROM files WHERE status = 'indexed'").get();
    return {
      files: Number(files?.n ?? 0),
      chunks: Number(chunks?.n ?? 0),
      failed: Number(failed?.n ?? 0),
      skipped: Number(skipped?.n ?? 0),
      indexed: Number(indexed?.n ?? 0),
    };
  }

  search(queryVector: Float32Array, limit: number): RagSearchHit[] {
    const rows = asStatement(this.sqlite, "SELECT path, ordinal, text, locator, embedding FROM chunks").all();
    let queryNorm = 0;
    for (let i = 0; i < queryVector.length; i += 1) queryNorm += queryVector[i]! * queryVector[i]!;
    queryNorm = Math.sqrt(queryNorm);
    if (queryNorm === 0) return [];
    const scored: RagSearchHit[] = [];
    for (const row of rows) {
      const embedding = bytesToFloat32(row.embedding);
      if (embedding.length === 0 || embedding.length !== queryVector.length) continue;
      let dot = 0;
      let norm = 0;
      for (let i = 0; i < embedding.length; i += 1) {
        dot += embedding[i]! * queryVector[i]!;
        norm += embedding[i]! * embedding[i]!;
      }
      if (dot === 0 || norm === 0) continue;
      const score = dot / (Math.sqrt(norm) * queryNorm);
      scored.push({
        path: String(row.path ?? ""),
        ordinal: Number(row.ordinal ?? 0),
        text: String(row.text ?? ""),
        locator: parseLocator(row.locator),
        score,
      });
    }
    scored.sort((left, right) => right.score - left.score || left.path.localeCompare(right.path) || left.ordinal - right.ordinal);
    return scored.slice(0, Math.max(1, limit));
  }
}

export function ragStorePathForWorkspace(workspaceRoot: string, signature: string): string {
  return join(workspaceRoot, ".rocket", "rag", `${signature}.sqlite`);
}
