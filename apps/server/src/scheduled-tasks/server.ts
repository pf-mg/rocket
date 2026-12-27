import { lookup } from "node:dns/promises";
import { join } from "node:path";

import { classifyProviderHostAddresses, resolveProviderBaseUrl } from "@openwork/provider-origin";
import type { ScheduledTaskOrigin } from "@openwork/types/scheduled-tasks";

import { ApiError } from "../errors.js";
import type { AutonomyEngine } from "../execution-runner.js";
import { runtimeStorageDir } from "../runtime-db.js";
import type { createWorkspaceOpencodeClient, unwrapOpencodeResult } from "../server.js";
import type { ServerConfig, WorkspaceInfo } from "../types.js";
import type { ScheduledTaskEngine } from "./executor.js";
import { ScheduledTaskScheduler, type ScheduledTaskSchedulerOptions } from "./scheduler.js";
import { ScheduledTaskStore } from "./store.js";

type WorkspaceClient = ReturnType<typeof createWorkspaceOpencodeClient>;

const DNS_CACHE_MS = 60_000;
const schedulers = new WeakMap<ServerConfig, ScheduledTaskScheduler>();

/** The scheduler of a running server, for the process that embeds it. */
export function scheduledTasksForConfig(config: ServerConfig): ScheduledTaskScheduler | null {
  return schedulers.get(config) ?? null;
}

function createHostnameOriginResolver(): (hostname: string) => Promise<ScheduledTaskOrigin | null> {
  const cache = new Map<string, { origin: ScheduledTaskOrigin; expiresAt: number }>();
  return async (hostname) => {
    const cached = cache.get(hostname);
    if (cached && cached.expiresAt > Date.now()) return cached.origin;
    try {
      const addresses = await lookup(hostname, { all: true });
      const origin = classifyProviderHostAddresses(addresses.map((entry) => entry.address));
      if (origin) cache.set(hostname, { origin, expiresAt: Date.now() + DNS_CACHE_MS });
      return origin;
    } catch {
      return null;
    }
  };
}

function assertOk(result: { error?: unknown; response?: Response }, path: string): void {
  if (result.error === undefined) return;
  throw new ApiError(502, "opencode_request_failed", "OpenCode request failed", {
    path,
    status: result.response?.status,
    body: result.error,
  });
}

/** Adds to the autonomy engine what an unattended run needs. */
export function createScheduledTaskEngine(
  engine: AutonomyEngine,
  /** With a session id, the engine generation that owns the session answers. */
  client: (sessionId?: string) => WorkspaceClient,
  unwrap: typeof unwrapOpencodeResult,
): ScheduledTaskEngine {
  const providers = new Map<string, string | null>();
  /** Provider of the last exchange, read once per spell of work. */
  const providerOf = async (id: string): Promise<string | null> => {
    const messages = unwrap(await client(id).session.messages({ sessionID: id, limit: 4 }), "/session/message") as unknown[];
    for (const entry of [...messages].reverse()) {
      const info = (entry as { info?: { providerID?: unknown; model?: { providerID?: unknown } } }).info;
      const providerID = info?.providerID ?? info?.model?.providerID;
      if (typeof providerID === "string") return providerID;
    }
    return null;
  };
  return {
    ...engine,
    busySessions: async () => {
      const statuses = await engine.status();
      const busy = Object.entries(statuses).flatMap(([id, status]) =>
        (status as { type?: unknown } | null)?.type === "busy" ? [id] : []);
      for (const id of providers.keys()) if (!busy.includes(id)) providers.delete(id);
      if (busy.length === 0) return [];
      const opencode = client();
      const [permissions, questions] = await Promise.all([opencode.permission.list(), opencode.question.list()]);
      const waiting = new Set([...unwrap(permissions, "/permission"), ...unwrap(questions, "/question")].map((request) => request.sessionID));
      const sessions = [];
      for (const id of busy) {
        if (waiting.has(id)) continue;
        if (!providers.has(id)) providers.set(id, await providerOf(id).catch(() => null));
        sessions.push({ id, providerID: providers.get(id) ?? null });
      }
      return sessions;
    },
    session: async (id) => {
      const result = await client(id).session.get({ sessionID: id });
      if (result.response?.status === 404) return null;
      const session = unwrap(result, "/session/:id");
      return {
        id: session.id,
        parentID: session.parentID ?? null,
        archived: typeof session.time?.archived === "number" && session.time.archived > 0,
      };
    },
    providers: async () => {
      const list = unwrap(await client().provider.list(), "/provider");
      const connected = new Set(list.connected);
      return list.all.map((provider) => ({
        id: provider.id,
        name: provider.name || provider.id,
        baseUrl: resolveProviderBaseUrl(provider.options),
        models: Object.keys(provider.models ?? {}),
        connected: connected.has(provider.id),
      }));
    },
    toolRules: async () => {
      const [agents, settings] = await Promise.all([client().app.agents(), client().config.get()]);
      const list = unwrap(agents, "/agent");
      const name = unwrap(settings, "/config").default_agent ?? "build";
      const agent = list.find((entry) => entry.name === name) ?? list.find((entry) => entry.mode !== "subagent" && !entry.hidden);
      return agent?.permission ?? [];
    },
    connectors: async () => Object.keys(unwrap(await client().mcp.status(), "/mcp")),
    pendingRequests: async (sessionId) => {
      const opencode = client(sessionId);
      const [permissions, questions] = await Promise.all([opencode.permission.list(), opencode.question.list()]);
      return {
        permissions: unwrap(permissions, "/permission").map((request) => ({
          id: request.id,
          sessionID: request.sessionID,
          permission: request.permission,
          patterns: request.patterns ?? [],
          metadata: request.metadata ?? {},
          ...(request.tool ? { callID: request.tool.callID } : {}),
        })),
        questions: unwrap(questions, "/question").map((request) => ({ id: request.id, sessionID: request.sessionID })),
      };
    },
    replyPermission: async (sessionId, requestId, reply, message) =>
      assertOk(await client(sessionId).permission.reply({ requestID: requestId, reply, ...(message ? { message } : {}) }), "/permission/reply"),
    rejectQuestion: async (sessionId, requestId) =>
      assertOk(await client(sessionId).question.reject({ requestID: requestId }), "/question/reject"),
  };
}

export function createScheduledTasksForConfig(
  config: ServerConfig,
  options: Pick<ScheduledTaskSchedulerOptions, "engineFor" | "engineReady" | "authorizedFolders" | "log">,
): ScheduledTaskScheduler {
  const scheduler = new ScheduledTaskScheduler({
    ...options,
    store: new ScheduledTaskStore(join(runtimeStorageDir(config), "scheduled-tasks")),
    workspaces: (): WorkspaceInfo[] => config.workspaces,
    resolveHostnameOrigin: createHostnameOriginResolver(),
  });
  schedulers.set(config, scheduler);
  return scheduler;
}
