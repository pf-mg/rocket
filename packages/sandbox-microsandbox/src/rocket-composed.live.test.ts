import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { test } from "node:test";
import { createMicrosandboxProvider } from "./provider.js";
import { startSandboxEngine } from "../../../apps/server/src/sandbox-engine.js";

import { startEmbeddedServer } from "../../../apps/server/src/embedded.js";

const privateStorage = process.env.ROCKET_TEST_PRIVATE_STORAGE === "1";
const binary = process.env.ROCKET_SANDBOX_TEST_ENGINE;
test("composed engine dispatches a model tool call to a real local microVM", { skip: process.env.MICROSANDBOX_LIVE !== "1" || !binary, timeout: 180_000 }, async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "rocket-composed-")));
  const project = join(root, "project"), plugin = join(root, "plugin"), privateRoot = join(root, "private");
  await mkdir(project); await mkdir(plugin); await mkdir(privateRoot);
  const secret = join(root, "secret"); await writeFile(secret, "host-secret");
  execFileSync("bun", ["build", resolve("../../apps/server/src/opencode-plugins/openwork-sandbox-v2.ts"), "--target", "node", "--format", "esm", "--outfile", join(plugin, "server.js")], { stdio: "ignore" });
  await writeFile(join(plugin, "package.json"), '{"type":"module"}');
  let calls = 0, tools: string[] = [];
  const model = createServer(async (req, res) => {
    let text = ""; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text); tools = (body.tools ?? []).map((entry: { function?: { name?: string } }) => entry.function?.name).filter(Boolean).sort();
    const first = calls++ === 0;
    const delta = first ? { role: "assistant", tool_calls: [{ index: 0, id: "write", type: "function", function: { name: "write", arguments: JSON.stringify({ path: (privateStorage ? "/mnt/guest.txt" : join(project, "guest.txt")), content: "guest-write" }) } }, { index: 1, id: "shell", type: "function", function: { name: "shell", arguments: JSON.stringify({ command: `if test -e '${secret}'; then echo leaked; else echo inaccessible; fi; if test -e '${join(root, "history", "history.db")}'; then echo history-leaked; else echo history-inaccessible; fi` }) } }] } : { role: "assistant", content: "done" };
    const frame = (value: unknown, finish: string | null) => `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta: value, finish_reason: finish }] })}\n\n`;
    res.writeHead(200, { "content-type": "text/event-stream" }); res.end(frame(delta, null) + frame({}, first ? "tool_calls" : "stop") + "data: [DONE]\n\n");
  });
  await new Promise<void>(resolve => model.listen(0, "127.0.0.1", resolve));
  const address = model.address(); assert.ok(address && typeof address !== "string");
  let engine: Awaited<ReturnType<typeof startSandboxEngine>> | undefined;
  let app: Awaited<ReturnType<typeof startEmbeddedServer>> | undefined;
  try {
    const options = { binary: binary!, pluginDir: plugin, directory: project, privateRoot, historyDir: join(root, "history"), image: "alpine:3.22", externalDirectory: {}, protectedPaths: [], providers: { fixture: { name: "Fixture", package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: `http://127.0.0.1:${address.port}/v1`, apiKey: "fake", name: "fixture" }, models: { "gpt-6.1-sol": { name: "Fixture", capabilities: { tools: true, input: ["text"], output: ["text"] }, limit: { context: 128000, output: 4096 } } } } } };
    const startApp = () => startEmbeddedServer({
      host: "127.0.0.1", port: 0, configPath: join(root, "server.json"), workspaces: [project],
      token: "sandbox-client-token", hostToken: "sandbox-host-token", mandatorySandbox: options,
    });
    if (privateStorage) app = await startApp();
    else engine = await startSandboxEngine(options);
    const send = (path: string, method = "GET", body?: string, token = "sandbox-client-token") =>
      fetch(app!.url + path, { method, body, headers: { Authorization: `Bearer ${token}` } });
    const request = async (path: string, method = "GET", body?: unknown) => {
      if (!app) return engine!.request(path, { timeoutMs: 30_000, method, body });
      const response = await send(`/workspace/${app.config.workspaces[0]!.id}/opencode2${path}`, method, body === undefined ? undefined : JSON.stringify(body));
      return { status: response.status, json: await response.json() };
    };
    let imported: string | undefined;
    if (app) {
      assert.equal((await send("/files")).status, 403);
      assert.equal((await send("/experimental/engine-v2-preview", "PUT", "{}")).status, 403);
      assert.equal((await request("/api/pty")).status, 403);
      assert.equal((await request("/api/mcp")).status, 403);
      assert.equal((await request("/api/session/ses_1/prompt", "POST", { parts: [{ type: "file" }] })).status, 403);
      assert.equal((await send("/sandbox/transfer/import", "POST", "client data")).status, 401);
      assert.equal((await send("/sandbox/transfer/import", "POST", "x".repeat(65_537), "sandbox-host-token")).status, 400);
      const upload = await send("/sandbox/transfer/import", "POST", "fixture data", "sandbox-host-token");
      assert.equal(upload.status, 200, await upload.clone().text());
      imported = (await upload.json()).name;
    } else {
      await assert.rejects(request("/api/session/ses_1/shell", "POST", { command: "true" }), /blocked/);
      await assert.rejects(request("/api/file"), /blocked/);
    }
    let ready = false; for (let i = 0; i < 200 && !ready; i++) { ready = JSON.stringify((await request("/api/model")).json).includes("gpt-6.1-sol"); if (!ready) await new Promise(r => setTimeout(r, 50)); } assert.ok(ready);
    const session = await request("/api/session", "POST", { title: "composed", location: { directory: project }, model: { providerID: "fixture", id: "gpt-6.1-sol" }, permissions: [{ action: "*", resource: "*", effect: "allow" }] });
    assert.equal(session.status, 200); const id = (session.json as { data: { id: string } }).data.id;
    assert.equal((await request(`/api/session/${id}/prompt`, "POST", { text: "Use tools." })).status, 200);
    let messages: unknown; for (let i = 0; i < 240; i++) { messages = (await request(`/api/session/${id}/message`)).json; if (calls >= 2 && JSON.stringify(messages).includes('"finish":"stop"')) break; await new Promise(r => setTimeout(r, 50)); }
    assert.ok(calls >= 2); assert.deepEqual(tools, ["edit", "glob", "grep", "read", "shell", "write"]);
    if (!app) assert.equal(await readFile(join(project, "guest.txt"), "utf8"), "guest-write");
    else await assert.rejects(readFile(join(project, "guest.txt")), { code: "ENOENT" });
    assert.equal(await readFile(secret, "utf8"), "host-secret");
    assert.match(JSON.stringify(messages), /history-inaccessible/);
    if (app) {
      await assert.rejects(startApp(), /locked/);
      await app.stop();
      const history = join(root, "history");
      const volume = JSON.parse(await readFile(join(history, "volume.json"), "utf8"));
      const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" }, privateVolume: { name: volume.name, guestPath: "/mnt" } });
      const orphan = await provider.create({ idempotencyKey: "rocket-recovery-fixture", image: null, labels: {}, env: {}, storage: [], exposePorts: [] }, { timeoutMs: 120_000 });
      const boot = process.platform === "darwin"
        ? execFileSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], { encoding: "utf8" }).trim().toLowerCase()
        : (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
      const lock = join(history, `.engine-lock-${boot}`);
      const state = await mkdtemp(join(history, ".sandbox-run-"));
      await symlink(basename(state), lock, "dir");
      const exited = spawn("/usr/bin/true");
      await once(exited, "exit");
      const record = join(state, "owner.json");
      await writeFile(record, JSON.stringify({ ownerPid: process.pid, enginePid: exited.pid, guest: orphan.ref }));
      await assert.rejects(startApp(), /locked/);
      assert.equal((await provider.get(orphan.ref))?.state, "running");
      await writeFile(record, JSON.stringify({ ownerPid: exited.pid, enginePid: exited.pid, guest: orphan.ref }));
      app = await startApp();
      assert.equal(await provider.get(orphan.ref), null);
      const download = await send(`/sandbox/transfer/export/${imported}`, "GET", undefined, "sandbox-host-token");
      assert.equal(download.status, 200);
      assert.equal(await download.text(), "fixture data");
    } else {
      await assert.rejects(startSandboxEngine(options), /locked/);
      await engine!.close();
      engine = await startSandboxEngine(options);
    }
    const restored = await request(`/api/session/${id}`);
    assert.equal(restored.status, 200); assert.equal((restored.json as { data: { id: string } }).data.id, id);
    if (app) {
      await app.stop();
      const volume = JSON.parse(await readFile(join(root, "history", "volume.json"), "utf8"));
      const { Volume } = await import("microsandbox");
      await Volume.remove(volume.name);
      await assert.rejects(startApp(), (error: unknown) => (error as { code?: string }).code === "volumeNotFound");
    }
  } finally {
    await app?.stop(); await engine?.close(); model.closeAllConnections(); await new Promise<void>(r => model.close(() => r())); await rm(root, { recursive: true, force: true });
  }
});
