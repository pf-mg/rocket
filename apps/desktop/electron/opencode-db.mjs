import { existsSync } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";

import { opencodeDbCandidates } from "@openwork/paths";

/**
 * OpenCode uses one user-wide SQLite database by default, shared with any
 * standalone OpenCode install. Rocket keeps its own copy under userData so
 * another app/version cannot change the schema underneath it.
 */
export function resolveIsolatedOpencodeDatabasePath(userDataDir) {
  return path.join(userDataDir, "opencode", "opencode.db");
}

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

async function copySqliteSnapshot(sourcePath, targetPath) {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const temporaryPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  let db;
  try {
    db = await openSqliteReadOnly(sourcePath);
    db.prepare("VACUUM INTO ?").run(temporaryPath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close failures
    }
  }
  try {
    await rename(temporaryPath, targetPath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function quarantineOpencodeDatabase(dbPath, reason, options = {}) {
  const logWarn = options.logWarn ?? console.warn;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupBase = `${dbPath}.${reason}-${stamp}.bak`;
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

export async function prepareIsolatedOpencodeDatabase(options = {}) {
  const env = options.env ?? process.env;
  const explicit = typeof env.OPENCODE_DB === "string" ? env.OPENCODE_DB.trim() : "";
  if (explicit) {
    return { path: explicit, source: "explicit", migratedFrom: null, quarantinedPath: null };
  }
  const userDataDir = String(options.userDataDir ?? "").trim();
  if (!userDataDir) throw new Error("userDataDir is required to isolate the OpenCode database");
  const logInfo = options.logInfo ?? console.info;
  const logWarn = options.logWarn ?? console.warn;
  const target = resolveIsolatedOpencodeDatabasePath(userDataDir);
  await mkdir(path.dirname(target), { recursive: true });

  const targetState = await inspectOpencodeDatabase(target);
  if (targetState.status === "compatible" || targetState.status === "empty") {
    return { path: target, source: "existing", migratedFrom: null, quarantinedPath: null };
  }
  if (targetState.status === "incompatible" || targetState.status === "invalid") {
    const quarantinedPath = await quarantineOpencodeDatabase(target, targetState.status, { logWarn });
    logWarn(`[opencode-db] isolated database was ${targetState.status}; starting fresh${quarantinedPath ? ` (backup: ${quarantinedPath})` : ""}`);
    return { path: target, source: "fresh", migratedFrom: null, quarantinedPath };
  }

  const legacyCandidates = Array.isArray(options.legacyDbCandidates)
    ? options.legacyDbCandidates
    : (() => {
        const candidateEnv = { ...env };
        delete candidateEnv.OPENCODE_DB;
        return opencodeDbCandidates({
          env: candidateEnv,
          platform: options.platform ?? process.platform,
          ...(options.homeDir ? { homeDir: options.homeDir } : {}),
        });
      })();

  for (const candidateRaw of legacyCandidates) {
    const candidate = path.resolve(String(candidateRaw ?? ""));
    if (!candidate || candidate === path.resolve(target)) continue;
    const legacyState = await inspectOpencodeDatabase(candidate);
    if (legacyState.status !== "compatible") continue;
    try {
      await copySqliteSnapshot(candidate, target);
      logInfo(`[opencode-db] migrated compatible OpenCode database from ${candidate} to ${target}`);
      return { path: target, source: "migrated", migratedFrom: candidate, quarantinedPath: null };
    } catch (error) {
      logWarn(`[opencode-db] could not migrate ${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { path: target, source: "fresh", migratedFrom: null, quarantinedPath: null };
}
