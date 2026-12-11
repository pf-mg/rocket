import { afterEach, describe, expect, test } from "bun:test";
import { createServer as createHttpServer } from "node:http";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startServer } from "./server.js";
import type { ServerConfig } from "./types.js";

type Served = { port: number; stop: (closeActiveConnections?: boolean) => void | Promise<void> };

const stops: Array<() => void | Promise<void>> = [];
const roots: string[] = [];
const mockServers: Array<ReturnType<typeof createHttpServer>> = [];

afterEach(async () => {
  while (stops.length) await stops.pop()?.();
  while (mockServers.length) {
    const server = mockServers.pop()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

async function startMockEngine(options: { assistantError?: Record<string, unknown>; multiStep?: boolean } = {}) {
  let prompted = false;
  let messageFetches = 0;
  const assistant = options.assistantError
    ? {
        info: {
          id: "msg_assistant",
          role: "assistant",
          sessionID: "ses_studio",
          time: { created: 2, completed: 3 },
          error: options.assistantError,
        },
        parts: [],
      }
    : {
        info: { id: "msg_assistant", role: "assistant", sessionID: "ses_studio", time: { created: 2, completed: 3 } },
        parts: [
          { type: "text", text: "Capa azul aplicada e prévia atualizada." },
          {
            type: "tool",
            callID: "call_read",
            tool: "read",
            state: {
              status: "completed",
              input: { filePath: ".opencode/openwork/template-drafts/tpl_1/template.json" },
            },
          },
        ],
      };
  const stepOne = {
    info: {
      id: "msg_step_1",
      role: "assistant",
      sessionID: "ses_studio",
      time: { created: 2, completed: 3 },
    },
    parts: [
      { type: "text", text: "Vou examinar o modelo." },
      {
        type: "tool",
        callID: "call_read",
        tool: "read",
        state: { status: "completed", input: { filePath: ".opencode/openwork/template-drafts/tpl_1/template.json" } },
      },
      { type: "step-finish", reason: "tool-calls" },
    ],
  };
  const stepTwo = {
    info: {
      id: "msg_step_2",
      role: "assistant",
      sessionID: "ses_studio",
      time: { created: 4, completed: 5 },
    },
    parts: [
      { type: "text", text: "Layout atualizado com a capa azul." },
      { type: "step-finish", reason: "stop" },
    ],
  };
  const server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("content-type", "application/json");
    if (request.method === "GET" && url.pathname === "/session") {
      response.end(JSON.stringify([{ id: "ses_parent", title: "Existing session", parentID: null, time: { created: 1, updated: 1 } }]));
      return;
    }
    if (request.method === "POST" && url.pathname === "/session") {
      response.end(JSON.stringify({ id: "ses_studio", title: "Template Studio", time: { created: 1, updated: 1 } }));
      return;
    }
    if (request.method === "POST" && /^\/session\/[^/]+\/prompt_async$/.test(url.pathname)) {
      prompted = true;
      response.end("{}");
      return;
    }
    if (request.method === "GET" && url.pathname === "/session/status") {
      response.end(JSON.stringify(prompted ? { ses_studio: { type: "idle" } } : {}));
      return;
    }
    if (request.method === "GET" && /^\/session\/[^/]+\/message$/.test(url.pathname)) {
      if (!prompted) {
        response.end("[]");
        return;
      }
      messageFetches += 1;
      if (options.multiStep) {
        response.end(JSON.stringify(messageFetches <= 2 ? [stepOne] : [stepOne, stepTwo]));
        return;
      }
      response.end(JSON.stringify([assistant]));
      return;
    }
    if (request.method === "POST" && /^\/session\/[^/]+\/abort$/.test(url.pathname)) {
      response.end("{}");
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ message: "not found" }));
  });
  mockServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock engine did not bind");
  return `http://127.0.0.1:${address.port}`;
}

async function startOpenworkServer(workspaceRoot: string, engineBaseUrl: string) {
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 0,
    token: "owt_test_token",
    hostToken: "owt_host_token",
    approval: { mode: "auto", timeoutMs: 1000 },
    corsOrigins: ["*"],
    workspaces: [{
      id: "ws_1",
      name: "Workspace",
      path: workspaceRoot,
      preset: "starter",
      workspaceType: "local",
      baseUrl: engineBaseUrl,
    }],
    authorizedRoots: [workspaceRoot],
    readOnly: false,
    startedAt: Date.now(),
    tokenSource: "cli",
    hostTokenSource: "cli",
    logFormat: "pretty",
    logRequests: false,
  };
  const server = await startServer(config) as Served;
  stops.push(() => server.stop(true));
  return { base: `http://127.0.0.1:${server.port}`, token: config.token };
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Connection: "close" };
}

describe("template studio route", () => {
  test("creates a draft, streams a design turn and previews the result", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "openwork-template-studio-"));
    roots.push(workspace);
    await mkdir(join(workspace, ".git"), { recursive: true });
    const engineBaseUrl = await startMockEngine();
    const { base, token } = await startOpenworkServer(workspace, engineBaseUrl);

    const create = await fetch(`${base}/workspace/ws_1/templates/drafts`, {
      method: "POST",
      headers: auth(token),
      body: JSON.stringify({ name: "Relatório do Estúdio", description: "Modelo de teste." }),
    });
    expect(create.status).toBe(201);
    const draft = await create.json() as { draft: { id: string }; manifest: { slug: string } };
    expect(draft.manifest.slug).toBe("relatorio-do-estudio");

    const chat = await fetch(`${base}/workspace/ws_1/templates/drafts/${draft.draft.id}/chat`, {
      method: "POST",
      headers: { ...auth(token), Accept: "text/event-stream" },
      body: JSON.stringify({
        message: "Deixe a capa azul e aumente o título.",
        model: { providerID: "test", modelID: "vision" },
        highlightSlots: true,
      }),
    });
    expect(chat.status).toBe(200);
    expect(chat.headers.get("content-type")).toContain("text/event-stream");
    const stream = await chat.text();
    expect(stream).toContain("event: turn.started");
    expect(stream).toContain("event: activity");
    expect(stream).toContain("Lendo template.json");
    expect(stream).toContain("event: text.delta");
    expect(stream).toContain("Capa azul aplicada");
    expect(stream).toContain("event: preview.updated");
    expect(stream).toContain("data-ow-slot");
    expect(stream).toContain("event: turn.finished");

    const stored = await fetch(`${base}/workspace/ws_1/templates/drafts/${draft.draft.id}`, {
      headers: auth(token),
    });
    expect(stored.status).toBe(200);
    const storedBody = await stored.json() as { draft: { sessionId: string | null; model: unknown } };
    expect(storedBody.draft.sessionId).toBe("ses_studio");
    expect(storedBody.draft.model).toEqual({ providerID: "test", modelID: "vision", variant: null });

    const missingModel = await fetch(`${base}/workspace/ws_1/templates/drafts/${draft.draft.id}/chat`, {
      method: "POST",
      headers: { ...auth(token), Accept: "text/event-stream" },
      body: JSON.stringify({ message: "Sem modelo." }),
    });
    expect(missingModel.status).toBe(400);
    const missingModelBody = await missingModel.json() as { code?: string };
    expect(missingModelBody.code).toBe("template_studio_model_required");

    const preview = await fetch(`${base}/workspace/ws_1/templates/drafts/${draft.draft.id}/preview`, {
      method: "POST",
      headers: auth(token),
      body: JSON.stringify({}),
    });
    expect(preview.status).toBe(200);
    const previewBody = await preview.json() as { html: string; pages: number };
    expect(previewBody.pages).toBeGreaterThan(0);
    expect(previewBody.html).toContain("ow-page");
  });

  test("keeps polling while OpenCode reports idle between steps", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "openwork-template-studio-"));
    roots.push(workspace);
    await mkdir(join(workspace, ".git"), { recursive: true });
    const engineBaseUrl = await startMockEngine({ multiStep: true });
    const { base, token } = await startOpenworkServer(workspace, engineBaseUrl);

    const create = await fetch(`${base}/workspace/ws_1/templates/drafts`, {
      method: "POST",
      headers: auth(token),
      body: JSON.stringify({ name: "Modelo em etapas" }),
    });
    expect(create.status).toBe(201);
    const draft = await create.json() as { draft: { id: string } };

    const chat = await fetch(`${base}/workspace/ws_1/templates/drafts/${draft.draft.id}/chat`, {
      method: "POST",
      headers: { ...auth(token), Accept: "text/event-stream" },
      body: JSON.stringify({
        message: "Refaça o layout.",
        model: { providerID: "test", modelID: "vision" },
      }),
    });
    expect(chat.status).toBe(200);
    const stream = await chat.text();
    expect(stream).toContain("Layout atualizado com a capa azul.");
    expect(stream).not.toContain("sem produzir alterações");
  });

  test("surfaces provider errors instead of the empty-turn message", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "openwork-template-studio-"));
    roots.push(workspace);
    await mkdir(join(workspace, ".git"), { recursive: true });
    const engineBaseUrl = await startMockEngine({
      assistantError: {
        name: "APIError",
        data: {
          message: "This API key has expired. Create a new API key in OpenCode Console.",
          statusCode: 401,
          isRetryable: false,
          responseBody: JSON.stringify({
            error: { type: "authentication_error", code: "api_key_expired", message: "This API key has expired." },
          }),
        },
      },
    });
    const { base, token } = await startOpenworkServer(workspace, engineBaseUrl);

    const create = await fetch(`${base}/workspace/ws_1/templates/drafts`, {
      method: "POST",
      headers: auth(token),
      body: JSON.stringify({ name: "Modelo com erro" }),
    });
    expect(create.status).toBe(201);
    const draft = await create.json() as { draft: { id: string } };

    const chat = await fetch(`${base}/workspace/ws_1/templates/drafts/${draft.draft.id}/chat`, {
      method: "POST",
      headers: { ...auth(token), Accept: "text/event-stream" },
      body: JSON.stringify({
        message: "Crie o modelo.",
        model: { providerID: "test", modelID: "expired" },
      }),
    });
    expect(chat.status).toBe(200);
    const stream = await chat.text();
    expect(stream).toContain("event: turn.error");
    expect(stream).toContain("This API key has expired");
    expect(stream).toContain("api_key_expired");
    expect(stream).not.toContain("sem produzir alterações");
  });
});
