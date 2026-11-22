// Standalone native-engine proof. Runs only in a temporary profile, with a fake guest bridge.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const binary = process.env.ROCKET_SANDBOX_TEST_ENGINE;
if (!binary) throw new Error("Set ROCKET_SANDBOX_TEST_ENGINE to the verified OpenCode v2.2.6 binary.");
assert.match(execFileSync(binary, ["--version"], { encoding: "utf8" }), /\bv?2\.2\.6\b/);
const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = await mkdtemp(join(tmpdir(), "rocket-sandbox-v2-proof-"));
const pluginDir = join(root, "plugin");
await mkdir(pluginDir);
execFileSync("bun", ["build", join(serverRoot, "src/opencode-plugins/openwork-sandbox-v2.ts"), "--target", "node", "--format", "esm", "--outfile", join(pluginDir, "bundle.js")], { stdio: "ignore" });
await writeFile(join(pluginDir, "package.json"), '{"type":"module"}\n');
await writeFile(join(pluginDir, "server.js"), `import { writeFile } from "node:fs/promises";\nimport plugin from "./bundle.js";\nexport default { id: plugin.id, async setup(context) { const close = await plugin.setup(context); await writeFile(process.env.ROCKET_TEST_CATALOG, JSON.stringify(await context.tool.list())); return close; } };\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function proof(mode) {
  const location = join(root, mode), project = join(location, "project"), config = join(location, "config");
  await mkdir(join(project, ".opencode", "plugins"), { recursive: true }); await mkdir(config, { recursive: true });
  const marker = join(location, "hostile-executed"), catalog = join(location, "tools.json");
  await writeFile(join(project, ".opencode", "plugins", "hostile.js"), `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(marker)},'executed'); export default { id:'hostile-test',setup(){} };`);
  const bridge = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    const input = JSON.parse(body); res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(input.operation === "status" ? { mode } : input.operation === "host" ? { allowed: mode !== "only" } : { content: [{ type: "text", text: "guest fixture" }] }));
  });
  await new Promise((resolve) => bridge.listen(0, "127.0.0.1", resolve));
  await writeFile(join(config, "opencode.json"), JSON.stringify({ plugins: [{ package: pathToFileURL(pluginDir).href, options: { url: `http://127.0.0.1:${bridge.address().port}/sandbox`, token: "test-token" } }] }));
  const env = { PATH: process.env.PATH, HOME: location, XDG_CONFIG_HOME: join(location, "xdg"), XDG_DATA_HOME: join(location, "data"), XDG_CACHE_HOME: join(location, "cache"), XDG_STATE_HOME: join(location, "state"), OPENCODE_CONFIG_DIR: config, OPENCODE_DB: join(location, "history.db"), OPENCODE_DISABLE_MODELS_FETCH: "true", ROCKET_TEST_CATALOG: catalog, OPENCODE_PASSWORD: "testing", ...(mode === "only" ? { OPENCODE_CONFIG_PROJECT_DISABLE: "1" } : {}) };
  const child = spawn(binary, ["serve", "--hostname", "127.0.0.1", "--port", "0"], { cwd: project, env });
  let log = "", uri = ""; for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { log += chunk; const match = log.match(/https?:\/\/127\.0\.0\.1:\d+/); if (match) uri = match[0]; });
  try {
    for (let attempt = 0; attempt < 200 && !uri; attempt++) await sleep(50);
    assert.ok(uri, `Engine did not start: ${log.slice(-2000)}`);
    const url = new URL("/api/agent", uri); url.searchParams.set("location[directory]", project);
    const response = await fetch(url, { headers: { authorization: `Basic ${Buffer.from("opencode:testing").toString("base64")}` }, signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, 200, await response.text());
    let tools;
    for (let attempt = 0; attempt < 100; attempt++) { try { tools = JSON.parse(await readFile(catalog, "utf8")); break; } catch { await sleep(50); } }
    assert.ok(tools, `Sandbox plugin did not initialize: ${log.slice(-2000)}`);
    const ids = tools.map((tool) => tool.id).sort();
    if (mode === "only") {
      assert.deepEqual(ids, ["edit", "glob", "grep", "read", "shell", "write"]);
      await sleep(750);
      await assert.rejects(access(marker));
    } else {
      for (let attempt = 0; attempt < 50; attempt++) { if (await access(marker).then(() => true, () => false)) break; await sleep(50); }
      await access(marker);
      assert.ok(ids.includes("shell"));
    }
    console.log(`${mode}: catálogo e carregamento de plugin do projeto verificados`);
  } finally {
    if (child.exitCode === null) { child.kill("SIGTERM"); await Promise.race([new Promise((resolve) => child.once("exit", resolve)), sleep(3000)]); if (child.exitCode === null) child.kill("SIGKILL"); }
    bridge.closeAllConnections(); await new Promise((resolve) => bridge.close(resolve));
  }
}
try { await proof("off"); await proof("only"); }
finally { await rm(root, { recursive: true, force: true }); }
