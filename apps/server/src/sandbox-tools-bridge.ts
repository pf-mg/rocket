import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { serve } from "./serve-node.js";
import { SANDBOX_TOOL_NAMES, type SandboxToolCall, type SandboxToolResult } from "./sandbox-tool-host.js";

const requestSchema = z.object({
  operation: z.enum(["status", "prompt", "execute", "host"]),
  directory: z.string().min(1).max(4096),
  name: z.enum(SANDBOX_TOOL_NAMES).optional(), input: z.unknown().optional(),
  sessionId: z.string().min(1).max(256).optional(), callId: z.string().min(1).max(256).optional(),
}).strict();

type Runtime = {
  status(directory: string): Promise<{ mode: "only" }>;
  execute(directory: string, name: string, input: unknown, call: SandboxToolCall): Promise<SandboxToolResult>;
};

async function boundedBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256_000) throw new Error("body_too_large");
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(parts).toString("utf8");
}

/** Experimental engine-only bridge. No Rocket product path starts it yet. */
export async function createSandboxToolsBridge(runtime: Runtime) {
  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from(`Bearer ${token}`);
  const server = await serve({ hostname: "127.0.0.1", port: 0, fetch: async request => {
    const supplied = Buffer.from(request.headers.get("authorization") ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response(null, { status: 401 });
    if (request.headers.has("origin")) return new Response(null, { status: 403 });
    if (request.method !== "POST" || new URL(request.url).pathname !== "/sandbox") return new Response(null, { status: 404 });
    try {
      const call = requestSchema.parse(JSON.parse(await boundedBody(request)));
      if (call.operation === "host") return new Response(null, { status: 403 });
      const status = await runtime.status(call.directory);
      if (status.mode !== "only") throw new Error("mandatory_sandbox_unavailable");
      if (call.operation === "status") return Response.json(status, { headers: { "Cache-Control": "no-store" } });
      if (call.operation === "prompt") return Response.json({ accepted: true });
      if (!call.name || !call.sessionId) return new Response(null, { status: 400 });
      const result = await runtime.execute(call.directory, call.name, call.input, {
        sessionID: call.sessionId, signal: request.signal, ...(call.callId ? { id: call.callId } : {}),
      });
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof Error && error.message === "body_too_large") return new Response(null, { status: 413 });
      return Response.json({ error: "Não foi possível executar no sandbox. Nada foi executado no computador." }, { status: 503 });
    }
  } });
  return { url: `http://127.0.0.1:${server.port}/sandbox`, token, close: () => server.stop() };
}
