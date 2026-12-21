import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  inspectOpencodeDatabase,
  prepareRocketDatabase,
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

const dbPathIn = (root) => path.join(root, "engine", "opencode.db");

test("keeps an existing compatible Rocket database untouched", async () => {
  await withTempRoot(async (root) => {
    const target = dbPathIn(root);
    createDatabase(target, ["session"], { session: ["ses_target"] });

    const result = await prepareRocketDatabase({ dbPath: target });

    assert.equal(result.path, target);
    assert.equal(result.source, "existing");
    assert.equal(result.quarantinedPath, null);
    const db = new DatabaseSync(target, { readOnly: true });
    try {
      assert.deepEqual(db.prepare("SELECT id FROM session").all().map((row) => row.id), ["ses_target"]);
    } finally {
      db.close();
    }
  });
});

test("starts fresh when the Rocket database is missing and creates only its folder", async () => {
  await withTempRoot(async (root) => {
    const target = dbPathIn(root);
    const result = await prepareRocketDatabase({ dbPath: target });
    assert.equal(result.source, "fresh");
    assert.equal(result.quarantinedPath, null);
    assert.equal((await inspectOpencodeDatabase(target)).status, "missing");
    assert.deepEqual(await readdir(path.dirname(target)), []);
  });
});

test("renames an incompatible Rocket database to .bak-<date> and starts fresh", async () => {
  await withTempRoot(async (root) => {
    const target = dbPathIn(root);
    createDatabase(target, ["session_v2"], { session_v2: ["ses_bad"] });

    const result = await prepareRocketDatabase({ dbPath: target, logWarn: () => {} });

    assert.equal(result.path, target);
    assert.equal(result.source, "fresh");
    assert.ok(result.quarantinedPath);
    assert.match(path.basename(result.quarantinedPath), /^opencode\.db\.bak-.+/);
    await assert.rejects(() => stat(target));
    assert.equal((await inspectOpencodeDatabase(result.quarantinedPath)).status, "incompatible");
  });
});

test("renames an invalid Rocket database file and treats an empty file as existing", async () => {
  await withTempRoot(async (root) => {
    const target = dbPathIn(root);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "not a sqlite database", "utf8");

    const invalid = await prepareRocketDatabase({ dbPath: target, logWarn: () => {} });
    assert.equal(invalid.source, "fresh");
    assert.ok(invalid.quarantinedPath);
    await assert.rejects(() => stat(target));

    await writeFile(target, "");
    const empty = await prepareRocketDatabase({ dbPath: target });
    assert.equal(empty.source, "existing");
    assert.equal(empty.quarantinedPath, null);
  });
});
