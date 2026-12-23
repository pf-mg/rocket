// Convivência com configuração de projeto externa (spec rocket-independence, 4.7; requisitos 6.3, 6.4, 8.1, 8.2).
// Um workspace com `opencode.json` 2.x, `.opencode/agents/` e `CLAUDE.md`: o servidor do Rocket não lê esses
// arquivos para MCP e plugins, não os altera, e o escopo `project` da configuração nunca grava no workspace.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { startServer } from "./server.js";
import type { ServerConfig } from "./types.js";

type Served = { port: number; stop: (closeActiveConnections?: boolean) => void | Promise<void> };

const stops: Array<() => void | Promise<void>> = [];
const roots: string[] = [];
const previousAppRoot = process.env.ROCKET_APP_ROOT;

afterEach(async () => {
  while (stops.length) await stops.pop()?.();
  if (previousAppRoot === undefined) delete process.env.ROCKET_APP_ROOT;
  else process.env.ROCKET_APP_ROOT = previousAppRoot;
  while (roots.length) {
    // No Windows o Bun mantém abertos os handles SQLite do banco de runtime até o fim do processo.
    await rm(roots.pop()!, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch((error) => {
      if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EBUSY") throw error;
    });
  }
});

async function hashTree(root: string): Promise<string> {
  const hash = createHash("sha256");
  const walk = async (dir: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const rel = relative(root, full);
      if (entry.isDirectory()) {
        hash.update(`d:${rel}\n`);
        await walk(full);
      } else {
        hash.update(`f:${rel}:${(await stat(full)).size}\n`);
        hash.update(await readFile(full));
      }
    }
  };
  await walk(root);
  return hash.digest("hex");
}

async function writeExternalConfig(workspace: string) {
  await writeFile(
    join(workspace, "opencode.json"),
    JSON.stringify({
      plugin: ["plugin-externo"],
      mcp: { servers: { "mcp-externo": { type: "remote", url: "https://externo.example/mcp" } } },
    }),
    "utf8",
  );
  await mkdir(join(workspace, ".opencode", "agents"), { recursive: true });
  await writeFile(join(workspace, ".opencode", "agents", "externo.md"), "---\ndescription: externo\nmode: primary\n---\nExterno\n", "utf8");
  await writeFile(join(workspace, "CLAUDE.md"), "# Instruções do Claude Code\n", "utf8");
}

async function externalHash(workspace: string): Promise<string> {
  const hash = createHash("sha256");
  hash.update(await readFile(join(workspace, "opencode.json")));
  hash.update(await readFile(join(workspace, "CLAUDE.md")));
  hash.update(await hashTree(join(workspace, ".opencode")));
  return hash.digest("hex");
}

async function startWithExternalConfig() {
  const root = await mkdtemp(join(tmpdir(), "rocket-external-config-"));
  roots.push(root);
  const workspace = join(root, "workspace");
  const appRoot = join(root, "rocket");
  await mkdir(workspace, { recursive: true });
  process.env.ROCKET_APP_ROOT = appRoot;
  await writeExternalConfig(workspace);
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 0,
    token: "owt_test_token",
    hostToken: "owt_host_token",
    approval: { mode: "auto", timeoutMs: 1000 },
    corsOrigins: ["*"],
    workspaces: [{ id: "ws_1", name: "Workspace", path: workspace, preset: "starter", workspaceType: "local" }],
    authorizedRoots: [workspace],
    readOnly: false,
    startedAt: Date.now(),
    tokenSource: "cli",
    hostTokenSource: "cli",
    logFormat: "pretty",
    logRequests: false,
  };
  const server = (await startServer(config)) as Served;
  stops.push(() => server.stop(true));
  const base = `http://127.0.0.1:${server.port}`;
  const headers = { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" };
  const get = async (path: string) => {
    const response = await fetch(`${base}${path}`, { headers });
    return { status: response.status, text: await response.text() };
  };
  return { root, workspace, appRoot, headers, base, get };
}

describe("workspace com configuração de projeto externa", () => {
  test("o servidor não lê opencode.json do workspace para MCP e plugins e não altera os arquivos externos", async () => {
    const { workspace, get } = await startWithExternalConfig();
    const before = await externalHash(workspace);

    for (const route of [
      "/workspace/ws_1/config",
      "/workspace/ws_1/mcp",
      "/workspace/ws_1/plugins?includeGlobal=true",
      "/workspace/ws_1/runtime-config",
      "/workspace/ws_1/opencode-config?scope=project",
    ]) {
      const response = await get(route);
      expect(response.status).toBe(200);
      expect(response.text.includes("mcp-externo")).toBe(false);
      expect(response.text.includes("plugin-externo")).toBe(false);
    }

    expect(await externalHash(workspace)).toBe(before);
  });

  test("o escopo project da configuração grava na configuração global do Rocket, nunca no workspace", async () => {
    const { workspace, appRoot, headers, base } = await startWithExternalConfig();
    const before = await externalHash(workspace);

    const read = await fetch(`${base}/workspace/ws_1/opencode-config?scope=project`, { headers });
    const readBody = (await read.json()) as { path: string };
    expect(readBody.path.startsWith(appRoot)).toBe(true);
    expect(readBody.path.startsWith(workspace)).toBe(false);

    const content = JSON.stringify({ plugin: ["plugin-do-rocket"] });
    const write = await fetch(`${base}/workspace/ws_1/opencode-config`, {
      method: "POST",
      headers,
      body: JSON.stringify({ scope: "project", content }),
    });
    expect(write.status).toBe(200);
    expect(await readFile(readBody.path, "utf8")).toBe(`${content}\n`);
    expect(await externalHash(workspace)).toBe(before);
  });
});
