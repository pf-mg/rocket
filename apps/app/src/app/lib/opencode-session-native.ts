import type { Message, Part, Session, SessionStatus, Todo } from "@opencode-ai/sdk/v2/client";

import { createClient, unwrap, type FieldsResult } from "./opencode";
import type { OpenworkSessionSnapshot } from "./openwork-server";
import type { ResolvedWorkspaceEndpoint } from "./workspace-endpoint";

type NativeSessionEndpoint = Pick<ResolvedWorkspaceEndpoint, "opencodeBaseUrl" | "token">;
type RequestOptions = { signal?: AbortSignal };

/**
 * Initial snapshot window. Old sessions can contain hundreds of messages, so
 * the first paint only loads this tail and the full transcript is fetched on
 * demand when the user reaches for older history.
 */
export const SESSION_SNAPSHOT_MESSAGE_LIMIT = 140;

export type NativeSessionUpdateInput = {
  title?: string;
  time?: { archived?: number };
};

export type NativeSessionOperations = {
  get: (sessionId: string, options?: RequestOptions) => Promise<FieldsResult<Session>>;
  messages: (sessionId: string, limit: number | undefined, options?: RequestOptions) => Promise<FieldsResult<Array<{ info: Message; parts: Part[] }>>>;
  todo: (sessionId: string, options?: RequestOptions) => Promise<FieldsResult<Todo[]>>;
  status: (options?: RequestOptions) => Promise<FieldsResult<Record<string, SessionStatus>>>;
  update: (
    sessionId: string,
    input: NativeSessionUpdateInput,
    directory?: string,
    options?: RequestOptions,
  ) => Promise<FieldsResult<Session>>;
  delete: (sessionId: string, options?: RequestOptions) => Promise<FieldsResult<boolean>>;
};

export type NativeSessionDependencies = {
  createOperations?: (endpoint: NativeSessionEndpoint) => NativeSessionOperations;
};

function createNativeOperations(endpoint: NativeSessionEndpoint): NativeSessionOperations {
  const client = createClient(endpoint.opencodeBaseUrl, undefined, { mode: "openwork", token: endpoint.token });
  return {
    get: (sessionId, options) => client.session.get({ sessionID: sessionId }, options),
    messages: (sessionId, limit, options) => client.session.messages({ sessionID: sessionId, limit }, options),
    todo: (sessionId, options) => client.session.todo({ sessionID: sessionId }, options),
    status: (options) => client.session.status(undefined, options),
    update: (sessionId, input, directory, options) => client.session.update({
      sessionID: sessionId,
      ...(directory ? { directory } : {}),
      ...input,
    }, options),
    delete: (sessionId, options) => client.session.delete({ sessionID: sessionId }, options),
  };
}

function sessionOperations(endpoint: NativeSessionEndpoint, dependencies?: NativeSessionDependencies) {
  return (dependencies?.createOperations ?? createNativeOperations)(endpoint);
}

function unwrapSessionResult<T>(result: FieldsResult<T>, notFoundCode?: string): NonNullable<T> {
  try {
    return unwrap(result);
  } catch (error) {
    if (error instanceof Error) {
      Object.assign(error, { status: result.response.status });
      const code = result.error && typeof result.error === "object" && "code" in result.error && typeof result.error.code === "string"
        ? result.error.code
        : result.response.status === 404
          ? notFoundCode
          : undefined;
      if (code) Object.assign(error, { code });
    }
    throw error;
  }
}

export async function getNativeSession(
  endpoint: NativeSessionEndpoint,
  sessionId: string,
  options?: RequestOptions,
  dependencies?: NativeSessionDependencies,
) {
  const result = await sessionOperations(endpoint, dependencies).get(sessionId, options);
  return unwrapSessionResult(result, "session_not_found");
}

export async function listNativeSessionChildren(endpoint: NativeSessionEndpoint, sessionId: string) {
  const client = createClient(endpoint.opencodeBaseUrl, undefined, { mode: "openwork", token: endpoint.token });
  return unwrapSessionResult(await client.session.children({ sessionID: sessionId }), "session_not_found");
}

export async function getNativeSessionMessages(
  endpoint: NativeSessionEndpoint,
  sessionId: string,
  options?: RequestOptions & { limit?: number },
  dependencies?: NativeSessionDependencies,
) {
  const result = await sessionOperations(endpoint, dependencies).messages(sessionId, options?.limit, options);
  return unwrapSessionResult(result, "session_not_found");
}

export async function composeNativeSessionSnapshot(
  endpoint: NativeSessionEndpoint,
  sessionId: string,
  options?: RequestOptions & { limit?: number },
  dependencies?: NativeSessionDependencies,
): Promise<OpenworkSessionSnapshot> {
  const operations = sessionOperations(endpoint, dependencies);
  const [sessionResult, messagesResult, todoResult, statusResult] = await Promise.all([
    operations.get(sessionId, options),
    operations.messages(sessionId, options?.limit, options),
    operations.todo(sessionId, options),
    operations.status(options),
  ]);
  const session = unwrapSessionResult(sessionResult, "session_not_found");
  const messages = unwrapSessionResult(messagesResult, "session_not_found");
  const todos = unwrapSessionResult(todoResult, "session_not_found");
  const statuses = unwrapSessionResult(statusResult);
  return { session, messages, todos, status: statuses[sessionId] ?? { type: "idle" } };
}

export async function deleteNativeSession(
  endpoint: NativeSessionEndpoint,
  sessionId: string,
  options?: RequestOptions,
  dependencies?: NativeSessionDependencies,
) {
  const result = await sessionOperations(endpoint, dependencies).delete(sessionId, options);
  return unwrapSessionResult(result, "session_not_found");
}

export async function renameNativeSession(
  endpoint: NativeSessionEndpoint,
  sessionId: string,
  title: string,
  directory?: string,
  options?: RequestOptions,
  dependencies?: NativeSessionDependencies,
) {
  const result = await sessionOperations(endpoint, dependencies).update(
    sessionId,
    { title },
    directory,
    options,
  );
  return unwrapSessionResult(result, "session_not_found");
}
