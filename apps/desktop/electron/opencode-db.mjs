import { existsSync } from "node:fs";
import { mkdir, rename, stat } from "node:fs/promises";
import path from "node:path";

async function openSqliteReadOnly(filePath) {
  if (typeof process.versions.bun === "string") {
    const { Database } = await import("bun:sqlite");
    return new Database(filePath, { readonly: true });
  }
  const { DatabaseSync } = await import("node:sqlite");
  return new DatabaseSync(filePath, { readOnly: true });
}


/**
 * Mirrors OpenCode's own migration guard: a database with a `session` table is
 * compatible; a fresh/empty database is allowed to initialize; any other
 * non-empty schema (for example from another OpenCode version) is incompatible.
 */
export async function inspectOpencodeDatabase(dbPath) {
  let info;
  try {
    info = await stat(dbPath);
  } catch (error) {
    if (error?.code === "ENOENT") return { status: "missing", tables: [] };
    return { status: "invalid", tables: [] };
  }
  if (!info.isFile()) return { status: "invalid", tables: [] };
  if (info.size === 0) return { status: "empty", tables: [] };

  let db;
  try {
    db = await openSqliteReadOnly(dbPath);
    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all();
    const tables = Array.isArray(rows)
      ? rows.map((row) => String(row?.name ?? "")).filter(Boolean)
      : [];
    if (tables.includes("session")) return { status: "compatible", tables };
    if (tables.length === 0) return { status: "empty", tables };
    return { status: "incompatible", tables };
  } catch {
    return { status: "invalid", tables: [] };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close failures on an invalid database
    }
  }
}

export async function quarantineOpencodeDatabase(dbPath, options = {}) {
  const logWarn = options.logWarn ?? console.warn;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupBase = `${dbPath}.bak-${stamp}`;
  let backupPath = backupBase;
  let suffix = 1;
  while (existsSync(backupPath) || existsSync(`${backupPath}-wal`) || existsSync(`${backupPath}-shm`)) {
    suffix += 1;
    backupPath = `${backupBase}.${suffix}`;
  }
  try {
    await rename(dbPath, backupPath);
    for (const sidecar of ["-wal", "-shm"]) {
      if (!existsSync(`${dbPath}${sidecar}`)) continue;
      await rename(`${dbPath}${sidecar}`, `${backupPath}${sidecar}`).catch(() => undefined);
    }
    return backupPath;
  } catch (error) {
    logWarn(`[opencode-db] failed to quarantine ${dbPath}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/**
 * Garante que o banco do Rocket (`paths.engine.db`) seja utilizável. Um banco
 * incompatível ou inválido é renomeado para `<db>.bak-<data>` e o motor começa
 * com um banco novo. Nenhum banco externo é lido, copiado ou aceito.
 */
export async function prepareRocketDatabase(options = {}) {
  const dbPath = String(options.dbPath ?? "").trim();
  if (!dbPath) throw new Error("dbPath is required to prepare the Rocket database");
  const logWarn = options.logWarn ?? console.warn;
  await mkdir(path.dirname(dbPath), { recursive: true });

  const state = await inspectOpencodeDatabase(dbPath);
  if (state.status === "incompatible" || state.status === "invalid") {
    const quarantinedPath = await quarantineOpencodeDatabase(dbPath, { logWarn });
    logWarn(`[opencode-db] Rocket database was ${state.status}; starting fresh${quarantinedPath ? ` (backup: ${quarantinedPath})` : ""}`);
    return { path: dbPath, source: "fresh", quarantinedPath };
  }
  return { path: dbPath, source: state.status === "compatible" || state.status === "empty" ? "existing" : "fresh", quarantinedPath: null };
}
