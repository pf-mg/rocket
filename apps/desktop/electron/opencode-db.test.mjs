import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  inspectOpencodeDatabase,
  prepareIsolatedOpencodeDatabase,
  resolveIsolatedOpencodeDatabasePath,
} from "./opencode-db.mjs";

function createDatabase(filePath, tables, rows = {}) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new DatabaseSync(filePath);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    for (const table of tables) db.exec(`CREATE TABLE ${table} (id TEXT PRIMARY KEY, name TEXT)`);
    for (const [table, values] of Object.entries(rows)) {
      for (const value of values) db.prepare(`INSERT INTO ${table} (id, name) VALUES (?, ?)`).run(value, value);
    }
  } finally {
    db.close();
  }
}

async function withTempRoot(callback) {
  const root = await mkdtemp(path.join(tmpdir(), "openwork-opencode-db-"));
  try {
    await callback(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("uses an isolated database path under userData", () => {
  assert.equal(
    resolveIsolatedOpencodeDatabasePath("/Users/ada/Library/Application Support/com.differentai.openwork"),
    "/Users/ada/Library/Application Support/com.differentai.openwork/opencode/opencode.db",
  );
});

test("honors an explicit OPENCODE_DB override without touching the isolated path", async () => {
  await withTempRoot(async (root) => {
    const userData = path.join(root, "user-data");
    const result = await prepareIsolatedOpencodeDatabase({
      userDataDir: userData,
      env: { OPENCODE_DB: "/tmp/custom-opencode.db" },
    });
    assert.equal(result.path, "/tmp/custom-opencode.db");
    assert.equal(result.source, "explicit");
  });
});

test("copies a compatible legacy OpenCode database into the isolated path", async () => {
  await withTempRoot(async (root) => {
    const userData = path.join(root, "user-data");
    const legacy = path.join(root, "legacy", "opencode.db");
    createDatabase(legacy, ["session", "message", "part"], { session: ["ses_legacy"] });

    const result = await prepareIsolatedOpencodeDatabase({
      userDataDir: userData,
      env: {},
      legacyDbCandidates: [legacy],
      logInfo: () => {},
    });

    const target = resolveIsolatedOpencodeDatabasePath(userData);
    assert.equal(result.path, target);
    assert.equal(result.source, "migrated");
    assert.equal(result.migratedFrom, legacy);
    assert.equal((await inspectOpencodeDatabase(target)).status, "compatible");
    assert.equal((await inspectOpencodeDatabase(legacy)).status, "compatible");

    const db = new DatabaseSync(target, { readOnly: true });
    try {
      const row = db.prepare("SELECT id FROM session WHERE id = ?").get("ses_legacy");
      assert.equal(row?.id, "ses_legacy");
    } finally {
      db.close();
    }
  });
});

test("skips an incompatible legacy database and starts with a fresh isolated path", async () => {
  await withTempRoot(async (root) => {
    const userData = path.join(root, "user-data");
    const legacy = path.join(root, "legacy", "opencode.db");
    createDatabase(legacy, ["session_v2"], { session_v2: ["ses_v2"] });

    const result = await prepareIsolatedOpencodeDatabase({
      userDataDir: userData,
      env: {},
      legacyDbCandidates: [legacy],
    });

    const target = resolveIsolatedOpencodeDatabasePath(userData);
    assert.equal(result.path, target);
    assert.equal(result.source, "fresh");
    assert.equal((await inspectOpencodeDatabase(target)).status, "missing");
    assert.equal((await inspectOpencodeDatabase(legacy)).status, "incompatible");
  });
});

test("keeps an existing compatible isolated database instead of overwriting it", async () => {
  await withTempRoot(async (root) => {
    const userData = path.join(root, "user-data");
    const target = resolveIsolatedOpencodeDatabasePath(userData);
    const legacy = path.join(root, "legacy", "opencode.db");
    createDatabase(target, ["session"], { session: ["ses_target"] });
    createDatabase(legacy, ["session"], { session: ["ses_legacy"] });

    const result = await prepareIsolatedOpencodeDatabase({
      userDataDir: userData,
      env: {},
      legacyDbCandidates: [legacy],
    });

    assert.equal(result.source, "existing");
    assert.equal(result.quarantinedPath, null);
    const db = new DatabaseSync(target, { readOnly: true });
    try {
      const ids = db.prepare("SELECT id FROM session").all().map((row) => row.id);
      assert.deepEqual(ids, ["ses_target"]);
    } finally {
      db.close();
    }
  });
});

test("quarantines an incompatible isolated database and starts fresh", async () => {
  await withTempRoot(async (root) => {
    const userData = path.join(root, "user-data");
    const target = resolveIsolatedOpencodeDatabasePath(userData);
    createDatabase(target, ["session_v2"], { session_v2: ["ses_bad"] });

    const result = await prepareIsolatedOpencodeDatabase({
      userDataDir: userData,
      env: {},
      legacyDbCandidates: [],
      logWarn: () => {},
    });

    assert.equal(result.path, target);
    assert.equal(result.source, "fresh");
    assert.ok(result.quarantinedPath);
    assert.match(path.basename(result.quarantinedPath), /^opencode\.db\.incompatible-.*\.bak$/);
    await assert.rejects(() => stat(target));
    assert.equal((await inspectOpencodeDatabase(result.quarantinedPath)).status, "incompatible");
  });
});

test("quarantines an invalid isolated database file and treats an empty file as fresh", async () => {
  await withTempRoot(async (root) => {
    const userData = path.join(root, "user-data");
    const target = resolveIsolatedOpencodeDatabasePath(userData);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "not a sqlite database", "utf8");

    const invalid = await prepareIsolatedOpencodeDatabase({
      userDataDir: userData,
      env: {},
      legacyDbCandidates: [],
      logWarn: () => {},
    });
    assert.equal(invalid.source, "fresh");
    assert.ok(invalid.quarantinedPath);
    await assert.rejects(() => stat(target));

    await writeFile(target, "");
    const empty = await prepareIsolatedOpencodeDatabase({
      userDataDir: userData,
      env: {},
      legacyDbCandidates: [],
    });
    assert.equal(empty.source, "existing");
    assert.equal(empty.quarantinedPath, null);
  });
});
