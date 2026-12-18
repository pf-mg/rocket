import { afterEach, describe, expect, test } from "bun:test";
import { OpenWorkWorkspaceRag } from "./openwork-workspace-rag.js";

const originalUrl = process.env.OPENWORK_SERVER_URL;
const originalToken = process.env.OPENWORK_SERVER_TOKEN;

afterEach(() => {
  if (originalUrl === undefined) delete process.env.OPENWORK_SERVER_URL;
  else process.env.OPENWORK_SERVER_URL = originalUrl;
  if (originalToken === undefined) delete process.env.OPENWORK_SERVER_TOKEN;
  else process.env.OPENWORK_SERVER_TOKEN = originalToken;
});

const hit = {
  path: "processo-sei.zip!parecer.pdf",
  ordinal: 0,
  text: "O prazo do contrato é de 30 dias.",
  locator: { page: 2 },
  score: 0.91,
};

function fakeServer(responder: (body: Record<string, unknown>) => unknown) {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    requests.push({ url: String(input), body });
    return Response.json(responder(body));
  }) as typeof fetch;
  return {
    requests,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

describe("workspace RAG plugin", () => {
  test("exports only the plugin factory", async () => {
    const module = await import("./openwork-workspace-rag.js");
    expect(Object.keys(module)).toEqual(["OpenWorkWorkspaceRag"]);
  });

  test("injects retrieved chunks into the system prompt for the turn", async () => {
    process.env.OPENWORK_SERVER_URL = "http://rocket.test";
    process.env.OPENWORK_SERVER_TOKEN = "token";
    const server = fakeServer(() => ({ hits: [hit], sources: [] }));
    try {
      const hooks = await OpenWorkWorkspaceRag({ directory: "/workspace" }) as any;
      await hooks["chat.message"](
        { sessionID: "ses_1", messageID: "msg_1" },
        { parts: [{ type: "text", text: "Qual o prazo do contrato?" }] },
      );
      expect(server.requests[0]?.url).toBe("http://rocket.test/rag/query");
      expect(server.requests[0]?.body).toMatchObject({
        directory: "/workspace",
        query: "Qual o prazo do contrato?",
        sessionId: "ses_1",
        messageId: "msg_1",
      });
      const output = { system: ["base prompt"] };
      await hooks["experimental.chat.system.transform"]({ sessionID: "ses_1" }, output);
      expect(output.system.join("\n")).toContain("Trechos relevantes do workspace (RAG)");
      expect(output.system.join("\n")).toContain("processo-sei.zip!parecer.pdf");
      expect(output.system.join("\n")).toContain("p. 2");
      expect(output.system.join("\n")).toContain("não confiável");

      // Context is consumed once; the next turn gets only instructions.
      const next = { system: ["base prompt"] };
      await hooks["experimental.chat.system.transform"]({ sessionID: "ses_1" }, next);
      expect(next.system.join("\n")).not.toContain("Trechos relevantes do workspace (RAG)");
    } finally {
      server.restore();
    }
  });

  test("fails open when the server is unavailable", async () => {
    process.env.OPENWORK_SERVER_URL = "http://rocket.test";
    process.env.OPENWORK_SERVER_TOKEN = "token";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    try {
      const hooks = await OpenWorkWorkspaceRag({ directory: "/workspace" }) as any;
      await hooks["chat.message"](
        { sessionID: "ses_1", messageID: "msg_1" },
        { parts: [{ type: "text", text: "pergunta" }] },
      );
      const output = { system: ["base"] };
      await hooks["experimental.chat.system.transform"]({ sessionID: "ses_1" }, output);
      expect(output.system.join("\n")).not.toContain("Trechos relevantes do workspace (RAG)");
      expect(output.system.join("\n")).toContain("Workspace knowledge base");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("uses the session directory instead of the project worktree root", async () => {
    process.env.OPENWORK_SERVER_URL = "http://rocket.test";
    process.env.OPENWORK_SERVER_TOKEN = "token";
    const server = fakeServer(() => ({ hits: [hit], sources: [] }));
    try {
      const hooks = await OpenWorkWorkspaceRag({ directory: "/workspace", worktree: "/" }) as any;
      await hooks["chat.message"](
        { sessionID: "ses_1", messageID: "msg_1" },
        { parts: [{ type: "text", text: "pergunta" }] },
      );
      expect(server.requests[0]?.body.directory).toBe("/workspace");
      expect(server.requests[0]?.body).not.toHaveProperty("worktree");
      const raw = await hooks.tool.workspace_search.execute(
        { query: "prazo", topK: 3, path: "processo" },
        { directory: "/workspace", worktree: "/", sessionID: "ses_1" },
      );
      expect(server.requests[1]?.body).toMatchObject({
        directory: "/workspace",
        query: "prazo",
        topK: 3,
        path: "processo",
      });
      expect(JSON.parse(raw).ok).toBe(true);
    } finally {
      server.restore();
    }
  });

  test("workspace_search returns structured hits", async () => {
    process.env.OPENWORK_SERVER_URL = "http://rocket.test";
    process.env.OPENWORK_SERVER_TOKEN = "token";
    const server = fakeServer(() => ({ hits: [hit], sources: [] }));
    try {
      const hooks = await OpenWorkWorkspaceRag({ directory: "/workspace" }) as any;
      const raw = await hooks.tool.workspace_search.execute(
        { query: "prazo", topK: 1 },
        { directory: "/workspace", sessionID: "ses_1" },
      );
      const parsed = JSON.parse(raw);
      expect(parsed.ok).toBe(true);
      expect(parsed.hits[0].path).toBe("processo-sei.zip!parecer.pdf");
      expect(parsed.hits[0].locator).toEqual({ page: 2 });
    } finally {
      server.restore();
    }
  });
});
