import { timingSafeEqual } from "node:crypto";
import { serve } from "./serve-node.js";
import { startSandboxEngine } from "./sandbox-engine.js";
import { assertSandboxEngineRequest } from "./sandbox-engine-gate.js";
import { startSandboxProfileProviders } from "./sandbox-profile-providers.js";
import type { EmbeddedServerHandle } from "./embedded.js";
import type { ServerConfig } from "./types.js";

export type EmbeddedSandboxOptions = Pick<Parameters<typeof startSandboxEngine>[0], "binary" | "pluginDir" | "privateRoot" | "historyDir" | "image" | "providers" | "offlineImage" | "recoveryWait"> & {
  useProfileProviders?: boolean;
};

function authorized(request: Request, token: string) {
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function body(request: Request, maximum: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  try {
    while (reader) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maximum) throw new Error("Sandbox request too large");
      chunks.push(chunk.value);
    }
  } finally { reader?.releaseLock(); }
  return Buffer.concat(chunks);
}

export async function startEmbeddedSandbox(config: ServerConfig, options: EmbeddedSandboxOptions): Promise<EmbeddedServerHandle> {
  const [workspace] = config.workspaces;
  if (config.host !== "127.0.0.1" || config.workspaces.length !== 1 || workspace?.workspaceType !== "local" ||
      config.opencodeBaseUrl || workspace.baseUrl || config.readOnly || config.token === config.hostToken) {
    throw new Error("Mandatory sandbox requires one writable local workspace, loopback and separate tokens");
  }
  const profile = options.useProfileProviders ? await startSandboxProfileProviders(config) : null;
  const catalog = profile?.catalog ?? [];
  const engine = await startSandboxEngine({
    ...options, providers: options.useProfileProviders ? profile?.providers ?? {} : options.providers,
    storage: "private", directory: workspace.path, externalDirectory: {}, protectedPaths: [],
  }).catch(async error => {
    await profile?.stop();
    throw error;
  });
  const closeEngine = async () => {
    try { await engine.close(); } finally { await profile?.stop(); }
  };
  try {
    const listener = await serve({ hostname: config.host, port: config.port, async fetch(request) {
      const fail = (status: number, code: string) => Response.json({ code }, { status });
      const url = new URL(request.url);
      if (url.search || request.headers.has("origin")) return fail(403, "sandbox_request_blocked");
      if (url.pathname === "/health" && request.method === "GET") return Response.json({ ok: true });
      if (url.pathname.startsWith("/sandbox/transfer/")) {
        if (!authorized(request, config.hostToken)) return fail(401, "unauthorized");
        try {
          if (request.method === "POST" && url.pathname === "/sandbox/transfer/import") {
            return Response.json({ name: await engine.transfer!.importBytes(await body(request, 65_536)) });
          }
          const match = /^\/sandbox\/transfer\/export\/([^/]+)$/.exec(url.pathname);
          if (request.method === "GET" && match) {
            const bytes = await engine.transfer!.exportBytes(decodeURIComponent(match[1]!));
            return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
          }
        } catch { return fail(400, "sandbox_transfer_failed"); }
        return fail(403, "sandbox_request_blocked");
      }
      if (!authorized(request, config.token)) return fail(401, "unauthorized");
      const mount = `/workspace/${encodeURIComponent(workspace.id)}/opencode2`;
      if (!url.pathname.startsWith(`${mount}/`)) return fail(403, "sandbox_request_blocked");
      const path = url.pathname.slice(mount.length);
      if (options.useProfileProviders && request.method === "GET") {
        if (path === "/api/model") return Response.json({ data: catalog });
        if (path === "/api/provider") return fail(403, "sandbox_request_blocked");
      }
      let payload: Record<string, unknown> | undefined;
      try {
        if (path.endsWith("/diff")) throw new Error("Host diff is unavailable");
        assertSandboxEngineRequest(path, request.method, undefined);
        if (request.method === "POST") {
          const bytes = await body(request, 128_000);
          payload = bytes.length ? JSON.parse(bytes.toString("utf8")) : {};
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid body");
          assertSandboxEngineRequest(path, request.method, payload);
          if (path === "/api/session") {
            if (options.useProfileProviders) {
              const model = payload.model as { providerID?: unknown; id?: unknown } | undefined;
              if (!catalog.some(item => item.providerID === model?.providerID && item.id === model.id)) {
                return fail(403, "sandbox_request_blocked");
              }
            }
            payload = { title: payload.title, model: payload.model, permissions: payload.permissions, location: { directory: workspace.path } };
          } else if (path.endsWith("/prompt")) {
            if (typeof payload.text !== "string") throw new Error("Invalid prompt");
            payload = { text: payload.text };
          } else {
            payload = {};
          }
        }
      } catch { return fail(403, "sandbox_request_blocked"); }
      try {
        const response = await engine.request(path, { method: request.method, body: payload });
        return Response.json(response.json, { status: response.status });
      } catch { return fail(503, "sandbox_unavailable"); }
    } });
    config.port = listener.port;
    let stopped: Promise<void> | undefined;
    return {
      port: listener.port, url: `http://127.0.0.1:${listener.port}`, config,
      managedOpencode: null, managedOpencodeExecution: null, managedOpencodePool: () => null,
      stop: () => stopped ??= (async () => { try { await listener.stop(); } finally { await closeEngine(); } })(),
    };
  } catch (error) {
    await closeEngine();
    throw error;
  }
}
