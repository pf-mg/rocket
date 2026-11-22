import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { startSandboxEngine } from "../../../apps/server/src/sandbox-engine.js";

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
    const delta = first ? { role: "assistant", tool_calls: [{ index: 0, id: "write", type: "function", function: { name: "write", arguments: JSON.stringify({ path: join(project, "guest.txt"), content: "guest-write" }) } }, { index: 1, id: "shell", type: "function", function: { name: "shell", arguments: JSON.stringify({ command: `if test -e '${secret}'; then echo leaked; else echo inaccessible; fi; if test -e '${join(root, "history", "history.db")}'; then echo history-leaked; else echo history-inaccessible; fi` }) } }] } : { role: "assistant", content: "done" };
    const frame = (value: unknown, finish: string | null) => `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta: value, finish_reason: finish }] })}\n\n`;
    res.writeHead(200, { "content-type": "text/event-stream" }); res.end(frame(delta, null) + frame({}, first ? "tool_calls" : "stop") + "data: [DONE]\n\n");
  });
  await new Promise<void>(resolve => model.listen(0, "127.0.0.1", resolve));
  const address = model.address(); assert.ok(address && typeof address !== "string");
  let engine: Awaited<ReturnType<typeof startSandboxEngine>> | undefined;
  try {
    const options = { binary: binary!, pluginDir: plugin, directory: project, privateRoot, historyDir: join(root, "history"), image: "alpine:3.22", externalDirectory: {}, protectedPaths: [], providers: { fixture: { name: "Fixture", package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: `http://127.0.0.1:${address.port}/v1`, apiKey: "fake", name: "fixture" }, models: { "gpt-6.1-sol": { name: "Fixture", capabilities: { tools: true, input: ["text"], output: ["text"] }, limit: { context: 128000, output: 4096 } } } } } };
    engine = await startSandboxEngine(options);
    await assert.rejects(engine.request("/api/session/ses_1/shell", { method: "POST", body: { command: "true" } }), /blocked/);
    await assert.rejects(engine.request("/api/file"), /blocked/);
    await assert.rejects(engine.request("/api/session/ses_1/prompt", { method: "POST", body: { parts: [{ type: "file", url: "file:///host" }] } }), /attachments/);
    const request = (path: string, method = "GET", body?: unknown) => engine!.request(path, { timeoutMs: 30_000, method, body });
    let ready = false; for (let i = 0; i < 200 && !ready; i++) { ready = JSON.stringify((await request("/api/model")).json).includes("gpt-6.1-sol"); if (!ready) await new Promise(r => setTimeout(r, 50)); } assert.ok(ready);
    const session = await request("/api/session", "POST", { title: "composed", location: { directory: project }, model: { providerID: "fixture", id: "gpt-6.1-sol" }, permissions: [{ action: "*", resource: "*", effect: "allow" }] });
    assert.equal(session.status, 200); const id = (session.json as { data: { id: string } }).data.id;
    assert.equal((await request(`/api/session/${id}/prompt`, "POST", { text: "Use tools." })).status, 200);
    let messages: unknown; for (let i = 0; i < 240; i++) { messages = (await request(`/api/session/${id}/message`)).json; if (calls >= 2 && JSON.stringify(messages).includes('"finish":"stop"')) break; await new Promise(r => setTimeout(r, 50)); }
    assert.ok(calls >= 2); assert.deepEqual(tools, ["edit", "glob", "grep", "read", "shell", "write"]);
    assert.equal(await readFile(join(project, "guest.txt"), "utf8"), "guest-write"); assert.equal(await readFile(secret, "utf8"), "host-secret"); assert.match(JSON.stringify(messages), /inaccessible/); assert.match(JSON.stringify(messages), /history-inaccessible/);
    await assert.rejects(startSandboxEngine(options), /locked/);
    await engine.close();
    engine = await startSandboxEngine(options);
    const restored = await engine.request(`/api/session/${id}`, { timeoutMs: 30_000 });
    assert.equal(restored.status, 200); assert.equal((restored.json as { data: { id: string } }).data.id, id);
  } finally {
    await engine?.close(); model.closeAllConnections(); await new Promise<void>(r => model.close(() => r())); await rm(root, { recursive: true, force: true });
  }
});
