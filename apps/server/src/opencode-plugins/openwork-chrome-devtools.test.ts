import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { server } from "./openwork-chrome-devtools.js";

const previous = process.env.OPENWORK_UI_CONTROL_DISCOVERY;
afterEach(() => { if (previous === undefined) delete process.env.OPENWORK_UI_CONTROL_DISCOVERY; else process.env.OPENWORK_UI_CONTROL_DISCOVERY = previous; });

test("browser tools use the authenticated bridge and the originating session", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rocket-browser-plugin-"));
  let received: unknown;
  const http = createServer(async (req, res) => {
    expect(req.url).toBe("/browser/task");
    expect(req.headers.authorization).toBe("Bearer private-token");
    let body = ""; for await (const chunk of req) body += chunk;
    received = JSON.parse(body);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, tabId: "tab-1" }));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  try {
    const address = http.address(); if (!address || typeof address === "string") throw new Error("missing port");
    const discovery = join(dir, "bridge.json");
    await writeFile(discovery, JSON.stringify({ baseUrl: `http://127.0.0.1:${address.port}`, token: "private-token" }));
    process.env.OPENWORK_UI_CONTROL_DISCOVERY = discovery;
    const plugin = await server();
    const result = await plugin.tool.browser_open.execute({ url: "https://example.com" }, { sessionID: "conversation-a" });
    expect(JSON.parse(result as string)).toEqual({ ok: true, tabId: "tab-1" });
    expect(received).toEqual({ operation: "open", args: { url: "https://example.com" }, sessionId: "conversation-a" });
    const missing = await plugin.tool.browser_tabs.execute({}, {});
    expect(JSON.parse(missing as string).code).toBe("missing_session");

    const download = await plugin.tool.browser_download.execute(
      { tabId: "tab-1", destinationPath: "/workspace/sei/documento.pdf" },
      { sessionID: "conversation-a" },
    );
    expect(JSON.parse(download as string)).toEqual({ ok: true, tabId: "tab-1" });
    expect(received).toEqual({
      operation: "download",
      args: { tabId: "tab-1", destinationPath: "/workspace/sei/documento.pdf" },
      sessionId: "conversation-a",
    });

    // The engine's own workspace travels with the request so a session opened
    // outside the desktop's workspace registry can still save its downloads.
    const scoped = await server({ directory: "/tmp/demo-workspace" });
    await scoped.tool.browser_download.execute(
      { tabId: "tab-1", destinationPath: "/tmp/demo-workspace/projeto/documento.pdf" },
      { sessionID: "conversation-b" },
    );
    expect(received).toEqual({
      operation: "download",
      args: { tabId: "tab-1", destinationPath: "/tmp/demo-workspace/projeto/documento.pdf" },
      sessionId: "conversation-b",
      workspaceRoot: "/tmp/demo-workspace",
    });
  } finally {
    await new Promise<void>((resolve) => http.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
