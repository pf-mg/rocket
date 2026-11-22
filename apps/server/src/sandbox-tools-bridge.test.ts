import { expect, test } from "bun:test";
import { createSandboxToolsBridge } from "./sandbox-tools-bridge.js";

test("sandbox bridge authenticates, refuses browser origins and never falls back to host", async () => {
  const calls: string[] = [];
  const bridge = await createSandboxToolsBridge({
    async status(directory) { calls.push(`status:${directory}`); if (directory !== "/project") throw new Error("not registered"); return { mode: "only" }; },
    async execute(directory, name) { calls.push(`execute:${directory}:${name}`); return { content: [{ type: "text", text: "guest" }], metadata: { sandbox: true, truncated: false } }; },
  });
  const send = (body: unknown, authorization?: string, extra: Record<string, string> = {}) => fetch(bridge.url, { method: "POST", headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}), ...extra }, body: JSON.stringify(body) });
  const auth = `Bearer ${bridge.token}`;
  try {
    expect((await send({ operation: "status", directory: "/project" })).status).toBe(401);
    expect((await send({ operation: "status", directory: "/project" }, auth, { origin: "https://untrusted.example" })).status).toBe(403);
    expect((await send({ operation: "host", directory: "/project" }, auth)).status).toBe(403);
    expect((await send({ operation: "status", directory: "/other" }, auth)).status).toBe(503);
    expect((await send({ operation: "execute", directory: "/project", sessionId: "s", name: "shell", input: { command: "pwd" } }, auth)).status).toBe(200);
    expect(calls).toEqual(["status:/other", "status:/project", "execute:/project:shell"]);
    expect((await send({ operation: "execute", directory: "/project", sessionId: "s", name: "shell", input: "x".repeat(260_000) }, auth)).status).toBe(413);
  } finally { await bridge.close(); }
});
