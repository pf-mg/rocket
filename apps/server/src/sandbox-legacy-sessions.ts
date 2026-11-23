import { createHash } from "node:crypto";
import { lstat, open, stat } from "node:fs/promises";
import { join } from "node:path";
import { opencodeDbCandidates } from "@openwork/paths";
import { importNodeSqlite } from "./runtime-db.js";

const maxSessions = 100;
const maxParts = 1024;
const maxPartChars = 16 * 1024;
const maxTextBytes = 512 * 1024;
const legacyId = /^legacy_[a-f0-9]{64}$/;

type Row = Record<string, unknown>;
type Bindings = (string | number)[];
type Message = { id: string; role: "user" | "assistant"; text: string };
type Transcript = { id: string; title: string; updatedAt: number; messages: Message[] };

async function openSqlite(path: string, readOnly: boolean) {
  if (process.versions.bun) {
    const { Database } = await import("bun:sqlite");
    const db = new Database(path, { readonly: readOnly, create: !readOnly });
    return {
      all: (sql: string, ...args: Bindings) => db.query(sql).all(...args) as Row[],
      run: (sql: string, ...args: Bindings) => db.query(sql).run(...args).changes,
      exec: (sql: string) => db.exec(sql),
      close: () => db.close(),
    };
  }
  const { DatabaseSync } = await importNodeSqlite();
  const db = new DatabaseSync(path, { readOnly, allowExtension: false });
  return {
    all: (sql: string, ...args: Bindings) => db.prepare(sql).all(...args) as Row[],
    run: (sql: string, ...args: Bindings) => Number(db.prepare(sql).run(...args).changes),
    exec: (sql: string) => db.exec(sql),
    close: () => db.close(),
  };
}

async function fileInfo(path: string) {
  return lstat(path).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

async function readLegacySessions(workspace: string, candidates: string[]) {
  for (const source of candidates) {
    if (!await stat(source).then(info => info.isFile(), error => {
      if (error.code === "ENOENT") return false;
      throw error;
    })) continue;
    const db = await openSqlite(source, true);
    try {
      db.exec("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON; BEGIN");
      const tables = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND upper(ltrim(sql)) LIKE 'CREATE TABLE%' AND name IN ('session', 'message', 'part')");
      if (tables.length !== 3) continue;
      const rows = db.all(`SELECT id, substr(title, 1, 240) AS title, time_updated AS updatedAt
        FROM session WHERE directory = ? AND parent_id IS NULL ORDER BY time_updated DESC, id DESC LIMIT ?`, workspace, maxSessions + 1);
      const transcripts: Transcript[] = [];
      let skipped = 0;
      for (const row of rows.slice(0, maxSessions)) {
        if (typeof row.id !== "string" || !/^ses_[A-Za-z0-9_-]{1,128}$/.test(row.id)) { skipped++; continue; }
        const parts = db.all(`WITH
          messages AS (SELECT id, time_created, CASE WHEN json_valid(data) THEN data ELSE '{}' END AS info
            FROM message WHERE session_id = ?),
          parts AS (SELECT id, message_id, time_created, CASE WHEN json_valid(data) THEN data ELSE '{}' END AS info
            FROM part WHERE session_id = ?)
          SELECT messages.id, json_extract(messages.info, '$.role') AS role,
            substr(json_extract(parts.info, '$.text'), 1, ?) AS text
          FROM messages JOIN parts ON parts.message_id = messages.id
          WHERE json_extract(messages.info, '$.role') IN ('user', 'assistant')
            AND json_extract(parts.info, '$.type') = 'text' AND json_type(parts.info, '$.text') = 'text'
            AND coalesce(json_extract(parts.info, '$.synthetic'), 0) = 0 AND coalesce(json_extract(parts.info, '$.ignored'), 0) = 0
          ORDER BY messages.time_created, messages.id, parts.time_created, parts.id LIMIT ?`, row.id, row.id, maxPartChars + 1, maxParts + 1);
        let bytes = 0;
        const messages = new Map<string, Message>();
        for (const part of parts) {
          if (typeof part.id !== "string" || typeof part.text !== "string" || !part.text.trim() ||
              (part.role !== "user" && part.role !== "assistant")) continue;
          if (part.text.length > maxPartChars) { bytes = maxTextBytes + 1; break; }
          bytes += Buffer.byteLength(part.text) + 1;
          if (bytes > maxTextBytes) break;
          const previous = messages.get(part.id);
          if (previous) previous.text += "\n" + part.text;
          else messages.set(part.id, { id: String(messages.size), role: part.role, text: part.text });
        }
        if (!messages.size || bytes > maxTextBytes || parts.length > maxParts) { skipped++; continue; }
        transcripts.push({
          id: "legacy_" + createHash("sha256").update(row.id).digest("hex"),
          title: typeof row.title === "string" && row.title.trim() ? row.title : "Sessão legada",
          updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : 0,
          messages: [...messages.values()],
        });
      }
      return { transcripts, skipped, limited: rows.length > maxSessions };
    } finally {
      db.close();
    }
  }
  return { transcripts: [], skipped: 0, limited: false };
}

export function isImportedLegacySession(id: string) {
  return legacyId.test(id);
}

export function createSandboxLegacySessions(history: string, workspace: string, candidates = opencodeDbCandidates()) {
  const target = join(history, "legacy-transcripts.db");
  let pending: ReturnType<typeof importAll> | undefined;

  async function openArchive(readOnly: boolean) {
    const info = await fileInfo(target);
    if (info && !info.isFile()) throw new Error("Invalid sandbox legacy archive");
    if (!info && readOnly) return null;
    if (!info) await (await open(target, "wx", 0o600)).close();
    // The containing history directory is private and protected by the engine lock.
    const db = await openSqlite(target, readOnly);
    if (readOnly && !db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'legacy_transcript'").length) {
      db.close();
      return null;
    }
    return db;
  }

  async function importAll() {
    const { transcripts, skipped, limited } = await readLegacySessions(workspace, candidates);
    if (!transcripts.length) return { imported: 0, skipped, limited, firstId: null };
    const db = (await openArchive(false))!;
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS legacy_transcript (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at INTEGER NOT NULL, messages TEXT NOT NULL
      ); BEGIN IMMEDIATE`);
      let imported = 0;
      for (const transcript of transcripts) {
        imported += db.run("INSERT OR IGNORE INTO legacy_transcript VALUES (?, ?, ?, ?)",
          transcript.id, transcript.title, transcript.updatedAt, JSON.stringify(transcript.messages));
      }
      db.exec("COMMIT");
      return { imported, skipped, limited, firstId: transcripts[0]!.id };
    } finally {
      db.close();
    }
  }

  return {
    importAll: () => pending ??= importAll().finally(() => { pending = undefined; }),
    async drain() { await pending?.catch(() => undefined); },
    async list() {
      const db = await openArchive(true);
      if (!db) return [];
      try {
        return db.all("SELECT id, title FROM legacy_transcript ORDER BY updated_at DESC, id DESC")
          .map(row => ({ id: row.id, title: row.title, legacy: true as const }));
      } finally { db.close(); }
    },
    async get(id: string, messages: boolean) {
      if (!isImportedLegacySession(id)) return null;
      const db = await openArchive(true);
      if (!db) return null;
      try {
        const [row] = db.all("SELECT title, messages FROM legacy_transcript WHERE id = ?", id);
        if (!row) return null;
        return messages ? JSON.parse(String(row.messages)) : { id, title: row.title, legacy: true };
      } finally { db.close(); }
    },
  };
}
