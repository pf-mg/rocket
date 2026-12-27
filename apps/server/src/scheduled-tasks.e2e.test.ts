import { afterEach, expect, test } from "bun:test";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ScheduledTaskBatchItems, ScheduledTaskDetail, ScheduledTaskPreview, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { startServer } from "./server.js";
import { mkdtempOutsideOsTemp } from "./test-workspace-root.js";
import type { ServerConfig } from "./types.js";

const cleanups: Array<() => unknown> = [];
const previousRuntimeDb = process.env.OPENWORK_RUNTIME_DB;

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  if (previousRuntimeDb === undefined) delete process.env.OPENWORK_RUNTIME_DB;
  else process.env.OPENWORK_RUNTIME_DB = previousRuntimeDb;
});

/** Minimal engine: one session, one local provider, immediate answers. */
function startEngine() {
  const requests: Array<{ path: string; body: unknown }> = [];
  const messages: unknown[] = [];
  const engine = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (request.method === "POST") {
        const body: unknown = await request.json().catch(() => null);
        requests.push({ path: pathname, body });
        if (pathname === "/session") return Response.json({ id: "ses_run", parentID: "ses_task", time: {} });
        if (pathname.endsWith("/prompt_async")) {
          messages.push({
            info: { id: "msg_1", role: "assistant", time: { created: 1, completed: 2 } },
            parts: [{ type: "text", text: "Resumo pronto." }],
          });
          return new Response(null, { status: 204 });
        }
        return Response.json(true);
      }
      if (pathname === "/session/status") return Response.json({});
      if (pathname === "/session/ses_task") return Response.json({ id: "ses_task", time: {} });
      if (pathname.endsWith("/message")) return Response.json(messages);
      if (pathname === "/provider") {
        return Response.json({
          all: [{ id: "ollama", name: "Ollama", options: { baseURL: "http://127.0.0.1:11434/v1" }, models: { qwen3: {} } }],
          default: {},
          connected: ["ollama"],
        });
      }
      if (pathname === "/permission" || pathname === "/question") return Response.json([]);
      if (pathname === "/config") return Response.json({});
      if (pathname === "/agent") {
        return Response.json([{ name: "build", mode: "primary", options: {}, permission: [{ permission: "bash", pattern: "rm *", action: "deny" }] }]);
      }
      if (pathname === "/mcp") return Response.json({ "meu conector": { status: "connected" } });
      return Response.json({ message: "not found" }, { status: 404 });
    },
  });
  cleanups.push(() => engine.stop(true));
  return { url: `http://127.0.0.1:${engine.port}`, requests };
}

test("creates, runs, answers and deletes a task through the API", async () => {
  const root = await mkdtempOutsideOsTemp("rocket-scheduled-api-");
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  process.env.OPENWORK_RUNTIME_DB = join(root, "state", "runtime.sqlite");
  const engine = startEngine();
  const workspacePath = join(root, "workspace");
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 0,
    token: "owt_test_token",
    hostToken: "owt_host_token",
    approval: { mode: "auto", timeoutMs: 1000 },
    corsOrigins: ["*"],
    workspaces: [{ id: "ws_1", name: "Demo", path: workspacePath, preset: "starter", workspaceType: "local", baseUrl: engine.url }],
    authorizedRoots: [workspacePath],
    readOnly: false,
    startedAt: Date.now(),
    tokenSource: "cli",
    hostTokenSource: "cli",
    logFormat: "pretty",
    logRequests: false,
  };
  const server = await startServer(config);
  cleanups.push(() => server.stop());
  const origin = `http://127.0.0.1:${server.port}`;
  const issue = async (scope: string) => {
    const response = await fetch(`${origin}/tokens`, {
      method: "POST",
      headers: { "X-OpenWork-Host-Token": "owt_host_token", "Content-Type": "application/json" },
      body: JSON.stringify({ scope }),
    });
    return ((await response.json()) as { token: string }).token;
  };
  const owner = await issue("owner");
  const viewer = await issue("viewer");
  const call = async <T = Record<string, unknown>>(token: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  };
  const base = "/workspace/ws_1/scheduled-tasks";
  const input = {
    sessionId: "ses_task",
    prompt: "Resuma",
    schedule: { kind: "daily", timezone: "America/Sao_Paulo", hour: 9, minute: 0 },
    model: { providerID: "ollama", modelID: "qwen3" },
  };

  expect((await fetch(`${origin}/scheduled-tasks`)).status).toBe(401);
  expect((await call(viewer, "POST", base, input)).status).toBe(403);
  expect((await call(viewer, "PUT", "/scheduled-tasks/settings", { externalProviderPolicy: "allow" })).status).toBe(403);
  expect((await call(owner, "POST", base, { ...input, mode: "supervised" })).status).toBe(400);
  expect((await call(owner, "POST", base, { ...input, schedule: { kind: "daily" } })).status).toBe(400);

  const created = await call<{ task: ScheduledTaskView }>(owner, "POST", base, input);
  expect(created.status).toBe(201);
  const id = created.body.task.id;
  expect(await readdir(join(root, "state", "scheduled-tasks", "tasks"))).toEqual([`${id}.json`]);

  expect((await call(owner, "POST", `${base}/${id}/run`)).status).toBe(200);
  let detail: ScheduledTaskDetail | null = null;
  for (let index = 0; index < 400 && detail?.runs[0]?.status !== "succeeded"; index += 1) {
    await Bun.sleep(25);
    detail = (await call<ScheduledTaskDetail>(viewer, "GET", `${base}/${id}`)).body;
  }
  expect(detail?.runs[0]).toMatchObject({ status: "succeeded", sessionId: "ses_run", summary: "Resumo pronto." });
  expect(engine.requests.find((request) => request.path === "/session")?.body).toMatchObject({ parentID: "ses_task" });
  expect(engine.requests.find((request) => request.path.endsWith("/prompt_async"))?.body).toMatchObject({
    model: { providerID: "ollama", modelID: "qwen3" },
    parts: [{ type: "text", text: "Resuma" }],
  });

  expect((await call(owner, "POST", `${base}/${id}/pause`)).body).toMatchObject({ task: { state: "paused" } });
  expect((await call(owner, "POST", `${base}/${id}/resolve`, { action: "skip" })).status).toBe(409);

  const folder = join(workspacePath, "entrada");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "a.txt"), "a");
  const batch = { source: { kind: "folder", path: folder, extensions: ["txt"] }, moveProcessed: true };
  const preview = await call<ScheduledTaskPreview>(viewer, "POST", `${base}/preview`, { startNow: true, batch, model: input.model });
  expect(preview.body).toMatchObject({ occurrences: [], batch: { total: 1, types: { txt: 1 }, unauthorizedPath: null } });
  const outside = await call<ScheduledTaskPreview>(viewer, "POST", `${base}/preview`, {
    startNow: true, batch: { source: { kind: "folder", path: root } }, model: input.model,
  });
  expect(outside.body.batch).toMatchObject({ unauthorizedPath: root, total: 0 });
  expect((await call(owner, "PATCH", `${base}/${id}`, { batch: { source: { kind: "zip" } } })).status).toBe(400);
  expect((await call(viewer, "PATCH", `${base}/${id}`, { batch, startNow: true })).status).toBe(403);
  expect((await call(owner, "PATCH", `${base}/${id}`, { batch, startNow: true })).status).toBe(200);
  detail = null;
  for (let index = 0; index < 400 && !(detail?.runs[0]?.batch && detail.runs[0].status === "succeeded"); index += 1) {
    await Bun.sleep(25);
    detail = (await call<ScheduledTaskDetail>(viewer, "GET", `${base}/${id}`)).body;
  }
  const runPath = `${base}/${id}/batches/${detail!.runs[0]!.id}`;
  const items = await call<ScheduledTaskBatchItems>(viewer, "GET", `${runPath}/items?since=0`);
  expect(items.body.items).toMatchObject([{ name: "a.txt", status: "done" }]);
  const packs = await call<{ task: { packs: string[] } }>(owner, "POST", `${base}/${id}/packs`, { action: "allow", packs: ["consult"] });
  expect(packs.body.task.packs).toContain("consult");
  expect((await call(owner, "POST", `${base}/${id}/packs`, { action: "allow", packs: ["scripts"] })).status).toBe(400);
  expect((await call(owner, "POST", `${base}/${id}/packs`, { action: "allow", packs: ["tudo"] })).status).toBe(400);
  expect((await call(viewer, "POST", `${base}/${id}/packs`, { action: "allow", packs: ["organize"] })).status).toBe(403);
  // The internet is off unless asked for: its tools and the connectors are not offered to the model.
  const itemSession = JSON.stringify(engine.requests.filter((request) => request.path === "/session").at(-1)?.body);
  for (const permission of ["webfetch", "browser_*", "meu_conector_*"]) {
    expect(itemSession).toContain(JSON.stringify({ permission, pattern: "*", action: "deny" }));
  }
  expect(items.body.items[0]!.movedTo).toBe(join(folder, "Processed", "a.txt"));
  expect((await call(owner, "POST", `${runPath}/retry-failed`)).status).toBe(409);
  expect((await call(viewer, "POST", `${runPath}/return`)).status).toBe(403);
  expect((await call(owner, "POST", `${runPath}/return`)).body).toEqual({ returned: 1, failed: 0 });

  const audit = await call<{ items: Array<{ action: string }> }>(owner, "GET", "/workspace/ws_1/audit");
  expect(audit.body.items.map((entry) => entry.action)).toContain("scheduled_task.pause");
  expect((await call(owner, "DELETE", `${base}/${id}`)).status).toBe(200);
  expect((await call<{ tasks: unknown[] }>(owner, "GET", "/scheduled-tasks")).body.tasks).toEqual([]);
}, 20_000);
