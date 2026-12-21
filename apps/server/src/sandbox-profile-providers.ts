import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { join } from "node:path";
import { Readable } from "node:stream";
import { parse, type ParseError } from "jsonc-parser";
import { EnvService, isReservedEnvKey } from "./env-file.js";
import { selectPrimaryCredentialEnvName } from "./managed-provider-auth.js";
import { resolveGlobalOpenCodeConfigPath } from "./mcp.js";
import { serverRocketPaths } from "./rocket-paths.js";
import { ENGINE_GLOBAL_RUNTIME_CONFIG_ID, listRuntimeOpencodeConfigRows } from "./runtime-opencode-config-store.js";
import { serve } from "./serve-node.js";
import type { ServerConfig } from "./types.js";

const adapter = "@opencode-ai/ai/providers/openai-compatible";
const providerIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const modelIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,199}$/;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const displayName = (name: unknown, fallback: string) =>
  typeof name === "string" && name.trim() && !/[{}]/.test(name) ? name.trim().slice(0, 160) : fallback;

async function readConfig(path: string, jsonc = false) {
  const text = await readFile(path, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (text === null) return {};
  const errors: ParseError[] = [];
  const result: unknown = jsonc ? parse(text, errors, { allowTrailingComma: true }) : JSON.parse(text);
  if (errors.length) throw new Error("Não foi possível ler a configuração local de provedores do Rocket.");
  return record(result);
}

function loopbackEndpoint(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
        !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    if (url.hostname === "localhost") url.hostname = "127.0.0.1";
    url.pathname = url.pathname.replace(/\/+$/, "") + "/chat/completions";
    return url;
  } catch { return null; }
}

function usableKey(value: unknown) {
  return typeof value === "string" && value.trim() && !/[{}\r\n]/.test(value) ? value.trim() : undefined;
}

function requestLocalModel(endpoint: URL, key: string | undefined, input: unknown, signal: AbortSignal) {
  const request = endpoint.protocol === "https:" ? httpsRequest : httpRequest;
  const body = JSON.stringify(input);
  return new Promise<IncomingMessage>((resolve, reject) => {
    // A direct request keeps credentials out of a system proxy and never follows redirects.
    const upstream = request(endpoint, {
      agent: false, method: "POST", signal,
      headers: {
        "content-type": "application/json", "content-length": Buffer.byteLength(body),
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
    }, resolve);
    upstream.once("error", reject);
    upstream.end(body);
  });
}

function projectProviders(
  providers: Record<string, unknown>, disabled: Set<unknown>,
  auth: Record<string, unknown>, env: Map<string, string>,
) {
  return Object.entries(providers).flatMap(([id, value]) => {
    if (!providerIdPattern.test(id) || disabled.has(id)) return [];
    const provider = record(value);
    if (provider.npm !== "@ai-sdk/openai-compatible" && provider.npm !== "@ai-sdk/openai") return [];
    const options = record(provider.options);
    const endpoint = loopbackEndpoint(options.baseURL);
    if (!endpoint) return [];
    const envNames = Array.isArray(provider.env) ? provider.env.filter((name): name is string => typeof name === "string") : [];
    const explicitEnv = typeof options.apiKey === "string" ? /^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(options.apiKey)?.[1] : undefined;
    const envName = explicitEnv ?? selectPrimaryCredentialEnvName(envNames, env.keys());
    const authEntry = record(Object.hasOwn(auth, id) ? auth[id] : undefined);
    const key = usableKey(options.apiKey) ?? (authEntry.type === "api" ? usableKey(authEntry.key) : undefined)
      ?? (envName ? usableKey(env.get(envName)) : undefined);
    if (!key && (options.apiKey !== undefined || envNames.length || Object.hasOwn(auth, id))) return [];
    const models = Object.fromEntries(Object.entries(record(provider.models)).flatMap(([modelId, value]) => {
      if (!modelIdPattern.test(modelId)) return [];
      const model = record(value);
      const modalities = record(model.modalities);
      if (model.status === "deprecated" || (Array.isArray(modalities.input) && !modalities.input.includes("text")) ||
          (Array.isArray(modalities.output) && !modalities.output.includes("text"))) return [];
      const alias = typeof model.id === "string" && modelIdPattern.test(model.id) ? model.id : undefined;
      const limit = record(model.limit);
      const context = typeof limit.context === "number" && Number.isSafeInteger(limit.context) && limit.context >= 1024 ? limit.context : 32_768;
      const output = typeof limit.output === "number" && Number.isSafeInteger(limit.output) && limit.output > 0 ? limit.output : 4_096;
      return [[modelId, {
        name: displayName(model.name, modelId),
        ...(alias ? { modelID: alias } : {}),
        capabilities: { tools: model.tool_call !== false, input: ["text"], output: ["text"] },
        limit: { context, output: Math.min(context, output) },
      }]] as const;
    }));
    if (!Object.keys(models).length) return [];
    return [{ id, name: displayName(provider.name, id), endpoint, key, models }];
  });
}

export async function startSandboxProfileProviders(config: ServerConfig) {
  // Só a configuração e as credenciais do motor do próprio Rocket; nada do OpenCode externo.
  const paths = serverRocketPaths();
  const [global, rows] = await Promise.all([
    readConfig(resolveGlobalOpenCodeConfigPath(paths), true),
    listRuntimeOpencodeConfigRows(config),
  ]);
  const runtime = rows.find(row => row.workspaceId === ENGINE_GLOBAL_RUNTIME_CONFIG_ID)?.value;
  const selected = rows.find(row => row.workspaceId === config.workspaces[0]?.id)?.value;
  const disabled = new Set([...(Array.isArray(global.disabled_providers) ? global.disabled_providers : []),
    ...(runtime?.disabled_providers ?? []), ...(selected?.disabled_providers ?? [])]);
  const source = { ...record(global.provider), ...record(runtime?.provider) };
  if (!Object.keys(source).length) return null;
  const [auth, variables] = await Promise.all([
    readConfig(join(paths.engine.data, "opencode", "auth.json")),
    new EnvService().list(),
  ]);
  const targets = projectProviders(source, disabled, auth,
    new Map(variables.filter(entry => !isReservedEnvKey(entry.key)).map(entry => [entry.key, entry.value])));
  if (!targets.length) return null;

  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from(`Bearer ${token}`);
  const destinations = new Map(targets.map(target => [`/${target.id}/chat/completions`, target]));
  const unavailable = () => Response.json({ error: { message: "Provedor local indisponível." } }, { status: 502 });
  const listener = await serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 300, async fetch(request) {
    const url = new URL(request.url);
    const target = destinations.get(url.pathname);
    const authHeader = Buffer.from(request.headers.get("authorization") ?? "");
    if (request.method !== "POST" || url.search || request.headers.has("origin") || !target ||
        authHeader.length !== expected.length || !timingSafeEqual(authHeader, expected)) return new Response(null, { status: 403 });
    try {
      const input = record(await request.json());
      if (!Object.entries(target.models).some(([id, model]) => (model.modelID ?? id) === input.model)) {
        return new Response(null, { status: 403 });
      }
      const upstream = await requestLocalModel(target.endpoint, target.key, input,
        AbortSignal.any([request.signal, AbortSignal.timeout(300_000)]));
      if (!upstream.statusCode || upstream.statusCode < 200 || upstream.statusCode >= 300) {
        upstream.destroy();
        return unavailable();
      }
      const type = upstream.headers["content-type"];
      return new Response(Readable.toWeb(upstream) as unknown as ReadableStream, {
        headers: { "content-type": typeof type === "string" ? type : "application/json" },
      });
    } catch {
      return unavailable();
    }
  }});
  const providers = Object.fromEntries(targets.map(target => [target.id, {
    name: target.name, package: adapter,
    settings: { baseURL: `http://127.0.0.1:${listener.port}/${target.id}`, apiKey: token, name: target.id },
    models: target.models,
  }]));
  const catalog = targets.flatMap(target => Object.entries(target.models).map(([id, model]) => ({
    providerID: target.id, id, name: model.name,
  })));
  return { providers, catalog, stop: listener.stop };
}
