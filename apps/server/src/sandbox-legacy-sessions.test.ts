import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSandboxLegacySessions } from "./sandbox-legacy-sessions.js";

test("imports only safe text from the selected workspace and leaves the source untouched", async () => {
  const root = await mkdtemp(join(tmpdir(), "rocket-legacy-sessions-"));
  try {
    const source = join(root, "opencode.db");
    const history = join(root, "history");
    const workspace = join(root, "project");
    await mkdir(history);
    const db = new Database(source);
    try {
      db.exec(`
        CREATE TABLE session (id text, title text, directory text, parent_id text, time_updated integer);
        CREATE TABLE message (id text, session_id text, time_created integer, data text);
        CREATE TABLE part (id text, message_id text, session_id text, time_created integer, data text);
      `);
      const insert = db.prepare("INSERT INTO session VALUES (?, ?, ?, ?, ?)");
      insert.run("ses_first", "Histórico", workspace, null, 1);
      insert.run("ses_remote", "Outro workspace", workspace + "-other", null, 5);
      insert.run("ses_nested", "Subsessão", workspace, "ses_first", 4);
      insert.run("ses_big", "Grande", workspace, null, 3);
      const msg = db.prepare("INSERT INTO message VALUES (?, ?, ?, ?)");
      msg.run("m1", "ses_first", 1, '{"role":"user"}');
      msg.run("m2", "ses_first", 2, '{"role":"assistant"}');
      msg.run("m3", "ses_big", 1, '{"role":"user"}');
      const part = db.prepare("INSERT INTO part VALUES (?, ?, ?, ?, ?)");
      const add = (id: string, message: string, data: unknown, time = 1, session = "ses_first") =>
        part.run(id, message, session, time, JSON.stringify(data));
      add("p1", "m1", { type: "text", text: "<b>Texto literal</b>" });
      add("p2", "m1", { type: "file", url: "file:///secret.txt" }, 2);
      add("p3", "m2", { type: "tool", state: { output: "secret tool output" } });
      add("p4", "m2", { type: "text", text: "Resposta" }, 2);
      add("p5", "m2", { type: "text", text: "Texto sintético", synthetic: true }, 3);
      add("p6", "m2", { type: "text", text: "Outro workspace" }, 4, "ses_remote");
      add("p7", "m3", { type: "text", text: "x".repeat(20_000) }, 1, "ses_big");
      add("p8", "m2", { type: "text", text: "Continuação" }, 5);
    } finally { db.close(); }
    const before = await readFile(source);
    const store = createSandboxLegacySessions(history, workspace, [source]);
    expect(await store.list()).toEqual([]);
    const stats = await store.importAll();
    expect(stats).toMatchObject({ imported: 1, skipped: 1, limited: false });
    const id = stats.firstId!;
    expect(id).toMatch(/^legacy_/);
    expect(await store.importAll()).toMatchObject({ imported: 0, firstId: id });
    const reopened = createSandboxLegacySessions(history, workspace, [source]);
    expect(await reopened.list()).toEqual([{ id, title: "Histórico", legacy: true }]);
    expect(await reopened.get(id, true)).toEqual([
      { id: "0", role: "user", text: "<b>Texto literal</b>" },
      { id: "1", role: "assistant", text: "Resposta\nContinuação" },
    ]);
    expect(await reopened.get("ses_remote", true)).toBeNull();
    expect((await stat(join(history, "legacy-transcripts.db"))).mode & 0o777).toBe(0o600);
    expect((await readFile(source)).equals(before)).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
