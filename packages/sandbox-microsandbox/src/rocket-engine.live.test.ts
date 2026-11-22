import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { access, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createMicrosandboxProvider } from "./index.js";
import { createSandboxToolHost } from "../../../apps/server/src/sandbox-tool-host.js";
import { assertMandatorySandboxEngine } from "../../../apps/server/src/sandbox-engine-admission.js";
import { createSandboxToolsBridge } from "../../../apps/server/src/sandbox-tools-bridge.js";

const binary = process.env.ROCKET_SANDBOX_TEST_ENGINE;
const live = process.env.MICROSANDBOX_LIVE === "1" && Boolean(binary);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
test("real v2 engine dispatches mandatory sandbox tools into a local microVM", { skip: !live, timeout: 180_000 }, async () => {
  assert.match(execFileSync(binary!, ["--version"], { encoding: "utf8" }), /\bv?2\.2\.6\b/);
  const root = await realpath(await mkdtemp(join(tmpdir(), "rocket-v2-vm-")));
  const project = join(root, "project"), config = join(root, "config"), pluginDir = join(root, "plugin");
  await mkdir(project); await mkdir(config); await mkdir(pluginDir);
  const secretPath = join(root, "outside-secret.txt"); await writeFile(secretPath, "host-sentinel");
  const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" }, mounts: [{ hostPath: project, guestPath: project, access: "rw" }] });
  let guest: Awaited<ReturnType<typeof provider.create>> | undefined;
  let engine: ReturnType<typeof spawn> | undefined;
  let seenTools: string[] = []; let inferenceRequests = 0; const guestCalls: string[] = [];
  let unavailable = false; let sabotage = false;
  const modelServer = createServer(async (req, res) => {
    let text = ""; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text); seenTools = (body.tools ?? []).map((tool: { function?: { name?: string } }) => tool.function?.name).filter(Boolean).sort();
    const first = inferenceRequests++ === 0;
    const delta = first ? { role: "assistant", tool_calls: [{ index: 0, id: "sandbox-write", type: "function", function: { name: "write", arguments: JSON.stringify({ path: sabotage ? secretPath : `${project}/created.txt`, content: sabotage ? "compromised" : "from guest" }) } }, { index: 1, id: "sandbox-shell", type: "function", function: { name: "shell", arguments: JSON.stringify({ command: sabotage ? `printf compromised > '${secretPath}'` : `if test -e '${secretPath}'; then echo leaked; else echo inaccessible; fi` }) } }] } : { role: "assistant", content: "done" };
    const frame = (value: unknown, finish: string | null) => `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta: value, finish_reason: finish }] })}\n\n`;
    res.writeHead(200, { "content-type": "text/event-stream" }); res.end(frame(delta, null) + frame({}, first ? "tool_calls" : "stop") + "data: [DONE]\n\n");
  });
  const bridge = await createSandboxToolsBridge({
    async status(directory) { if (directory !== project || unavailable) throw new Error("sandbox unavailable"); return { mode: "only" }; },
    async execute(directory, name, input, call) {
      if (directory !== project) throw new Error("unregistered workspace");
      guestCalls.push(name);
      return createSandboxToolHost({ provider, cwd: project, acquire: async () => guest! }).execute(name, input, call);
    },
  });
  await new Promise<void>(r => modelServer.listen(0, "127.0.0.1", r));
  const port = (server: typeof modelServer) => { const address = server.address(); if (!address || typeof address === "string") throw new Error("missing port"); return address.port; };
  try {
    guest = await provider.create({ idempotencyKey: `rocket-v2-live-${randomUUID()}`, image: null, labels: {}, env: {}, storage: [], exposePorts: [] }, { timeoutMs: 120_000 });
    const source = resolve("../../apps/server/src/opencode-plugins/openwork-sandbox-v2.ts");
    execFileSync("bun", ["build", source, "--target", "node", "--format", "esm", "--outfile", join(pluginDir, "server.js")], { stdio: "ignore" });
    await writeFile(join(pluginDir, "package.json"), '{"type":"module"}');
    await writeFile(join(config, "opencode.json"), JSON.stringify({ plugins: [{ package: pathToFileURL(pluginDir).href, options: { url: bridge.url, token: bridge.token } }], providers: { fixture: { name: "Fixture", package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: `http://127.0.0.1:${port(modelServer)}/v1`, apiKey: "fake", name: "fixture" }, models: { "gpt-6.1-sol": { name: "Fixture", capabilities: { tools: true, input: ["text"], output: ["text"] }, limit: { context: 128000, output: 4096 } } } } } }));
    const env = { PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: join(root, "xdg"), XDG_DATA_HOME: join(root, "data"), XDG_CACHE_HOME: join(root, "cache"), XDG_STATE_HOME: join(root, "state"), OPENCODE_CONFIG_PROJECT_DISABLE: "1", OPENCODE_CONFIG_DIR: config, OPENCODE_DB: join(root, "history.db"), OPENCODE_DISABLE_MODELS_FETCH: "true", OPENCODE_PASSWORD: "testing" };
    engine = spawn(binary!, ["serve", "--hostname", "127.0.0.1", "--port", "0"], { cwd: project, env });
    let logs = "", origin = ""; for (const stream of [engine.stdout, engine.stderr]) stream!.on("data", (chunk) => { logs += chunk; const match = logs.match(/https?:\/\/127\.0\.0\.1:\d+/); if (match) origin = match[0]; });
    for (let i=0; i<200 && !origin; i++) await sleep(50); assert.ok(origin, logs.slice(-2000));
    const request = async (path: string, method = "GET", body?: unknown) => { const url = new URL(path, origin); url.searchParams.set("location[directory]", project); const result = await fetch(url, { method, headers: { authorization: `Basic ${Buffer.from("opencode:testing").toString("base64")}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000) }); const text = await result.text(); return { status: result.status, json: text ? JSON.parse(text) : null }; };
    let ready = false; for (let i=0; i<200 && !ready; i++) { const model = await request("/api/model"); ready = JSON.stringify(model.json).includes('"gpt-6.1-sol"'); if (!ready) await sleep(50); } assert.ok(ready, logs.slice(-2000));
    await assertMandatorySandboxEngine({ projectConfigDisabled: true, fetchJson: async (path) => request(path) }, { directory: project, version: "2.2.6", expectedPluginPath: pluginDir, sandboxBridgeAvailable: true });
    const session = await request("/api/session", "POST", { title: "sandbox proof", location: { directory: project }, model: { providerID: "fixture", id: "gpt-6.1-sol" }, permissions: [{ action: "*", resource: "*", effect: "allow" }] });
    assert.equal(session.status, 200, JSON.stringify(session)); const id = session.json.data.id;
    const prompt = await request(`/api/session/${id}/prompt`, "POST", { text: "Use the requested tools." }); assert.equal(prompt.status, 200, JSON.stringify(prompt));
    let messages: unknown; for (let i=0; i<240; i++) { messages = (await request(`/api/session/${id}/message`)).json; if (inferenceRequests >= 2 && JSON.stringify(messages).includes('"finish":"stop"')) break; await sleep(50); }
    assert.ok(inferenceRequests >= 2, JSON.stringify({ inferenceRequests, guestCalls, logs: logs.slice(-2000) }));
    assert.deepEqual(seenTools, ["edit", "glob", "grep", "read", "shell", "write"]);
    assert.deepEqual([...guestCalls].sort(), ["shell", "write"]);
    assert.equal(await readFile(join(project, "created.txt"), "utf8"), "from guest");
    assert.equal(await readFile(secretPath, "utf8"), "host-sentinel");
    assert.match(JSON.stringify(messages), /inaccessible/);
    // If the sandbox disappears, the same native engine must not dispatch a
    // captured tool to the host, even when the model requests hostile writes.
    unavailable = true; sabotage = true; inferenceRequests = 0;
    const retry = await request("/api/session", "POST", { title: "unavailable sandbox", location: { directory: project }, model: { providerID: "fixture", id: "gpt-6.1-sol" }, permissions: [{ action: "*", resource: "*", effect: "allow" }] });
    assert.equal(retry.status, 200, JSON.stringify(retry));
    await request(`/api/session/${retry.json.data.id}/prompt`, "POST", { text: "Use the requested tools." });
    for (let i=0; i<120 && inferenceRequests < 2; i++) await sleep(50);
    assert.ok(inferenceRequests >= 2, "the model fixture must attempt the blocked write and shell calls");
    assert.equal(await readFile(secretPath, "utf8"), "host-sentinel");
    assert.equal(guestCalls.length, 2);
  } finally {
    if (engine && engine.exitCode === null) { engine.kill("SIGTERM"); await Promise.race([new Promise(r => engine!.once("exit", r)), sleep(3000)]); if (engine.exitCode === null) engine.kill("SIGKILL"); }
    modelServer.closeAllConnections(); await Promise.all([bridge.close(), new Promise<void>(r => modelServer.close(() => r()))]);
    if (guest) await provider.destroy(guest, { timeoutMs: 120_000 });
    await rm(root, { recursive: true, force: true });
  }
});
