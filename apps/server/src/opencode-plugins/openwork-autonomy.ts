/**
 * OpenWork Autonomy plugin.
 *
 * Hooks only the engine's `permission.ask` stage. It never changes a decision
 * the engine already made: an engine `deny` stays denied. For an `ask`, the
 * per-session autonomy policy may answer `allow` (authorized operation) or
 * `deny` (fully autonomous execution blocked by policy).
 *
 * Tool starts are journaled so the execution record lists the tools used
 * without persisting tool arguments or page content.
 */
import {
  appendAutonomyJournalLine,
  autonomyDenialFeedback,
  autoQuestionAnswers,
  evaluateAutonomyPermission,
  forbiddenToolTarget,
  MAX_DENIAL_FEEDBACK,
  readAutonomySessionPolicy,
  refusedToolCall,
} from "../autonomy-policy.js";
import { commandPackInstructions } from "../command-packs.js";
import { appendAgentInstructions, createInstructionSection } from "./agent-instruction-compose.js";

type PluginInputLike = {
  directory?: string;
  worktree?: string;
  serverUrl?: URL | string;
};

type PermissionHookInput = {
  type: string;
  pattern?: string | Array<string>;
  title?: string;
  sessionID: string;
  metadata?: Record<string, unknown>;
};

type QuestionOptionLike = { label?: unknown };
type QuestionLike = { options?: QuestionOptionLike[] };
type QuestionEventProperties = {
  id?: unknown;
  sessionID?: unknown;
  questions?: unknown;
};

type PermissionV2EventProperties = {
  id?: unknown;
  sessionID?: unknown;
  action?: unknown;
  resources?: unknown;
  metadata?: unknown;
  message?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function workspaceRoots(input: PluginInputLike | undefined): string[] {
  return [input?.directory, input?.worktree]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim());
}

async function policyForSession(
  roots: string[],
  sessionId: string,
) {
  for (const root of roots) {
    const policy = await readAutonomySessionPolicy(root, sessionId).catch(() => null);
    if (policy) return policy;
  }
  return null;
}

async function postEngineJson(input: {
  serverUrl: URL | string | undefined;
  path: string;
  body: unknown;
  directory?: string;
}): Promise<boolean> {
  if (!input.serverUrl) return false;
  try {
    const base = new URL(input.serverUrl.toString());
    const url = new URL(input.path, base);
    if (input.directory) url.searchParams.set("directory", input.directory);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (url.username || url.password) {
      headers.Authorization = `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString("base64")}`;
      url.username = "";
      url.password = "";
    }
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(input.body),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function replyToQuestion(input: {
  serverUrl: URL | string | undefined;
  eventType: string;
  sessionID: string;
  requestID: string;
  answers: string[][];
  directory?: string;
}): Promise<boolean> {
  const path = input.eventType.includes(".v2.")
    ? `/api/session/${encodeURIComponent(input.sessionID)}/question/${encodeURIComponent(input.requestID)}/reply`
    : `/question/${encodeURIComponent(input.requestID)}/reply`;
  return await postEngineJson({
    serverUrl: input.serverUrl,
    path,
    body: { answers: input.answers },
    directory: input.directory,
  });
}

async function replyToV2Permission(input: {
  serverUrl: URL | string | undefined;
  sessionID: string;
  requestID: string;
  reply: "once" | "always" | "reject";
  message?: string;
  directory?: string;
}): Promise<boolean> {
  return await postEngineJson({
    serverUrl: input.serverUrl,
    path: `/api/session/${encodeURIComponent(input.sessionID)}/permission/${encodeURIComponent(input.requestID)}/reply`,
    body: { reply: input.reply, ...(input.message ? { message: input.message } : {}) },
    directory: input.directory,
  });
}

const MAX_KNOWN_COMMANDS = 500;

function denialDetail(decision: { packs?: string[]; wanted?: string; fault?: string }) {
  return {
    ...(decision.packs?.length ? { packs: decision.packs } : {}),
    ...(decision.wanted ? { wanted: decision.wanted } : {}),
    ...(decision.fault ? { fault: decision.fault } : {}),
  };
}

export const OpenWorkAutonomy = async (factoryInput?: PluginInputLike) => {
  const roots = workspaceRoots(factoryInput);
  const denials = new Map<string, number>();
  /** Not executions: there the limit is for each answer. */
  const conversations = new Set<string>();
  /** The engine asks with pieces of a command; only the call has all of it. */
  const commands = new Map<string, { command: string; workdir?: unknown }>();

  return {
    "permission.ask": async (
      input: PermissionHookInput,
      output: { status: "ask" | "deny" | "allow" },
    ): Promise<void> => {
      // Only an `ask` may be resolved by policy. A deny/allow is the engine's
      // own permission decision and is never broadened here.
      if (output.status !== "ask") return;
      if (!input?.sessionID) return;
      const policy = await policyForSession(roots, input.sessionID);
      if (!policy) return;
      const root = roots[0] ?? "";
      let decision;
      try {
        decision = evaluateAutonomyPermission(policy, input, root);
      } catch {
        return;
      }
      if (decision.action === "allow") output.status = "allow";
      else if (decision.action === "deny") output.status = "deny";
      if (policy.executionId) {
        await appendAutonomyJournalLine(root, policy.executionId, {
          at: Date.now(),
          executionId: policy.executionId,
          type: "permission.decision",
          ...(policy.taskId ? { taskId: policy.taskId } : {}),
          data: {
            sessionID: input.sessionID,
            permission: input.type,
            operation: decision.operation,
            decision: decision.action,
            reason: decision.reason,
            paths: decision.paths,
            ...denialDetail(decision),
          },
        });
      }
    },

    "experimental.chat.system.transform": async (
      input: { sessionID?: string },
      output: { system: string[] },
    ): Promise<void> => {
      const sessionID = typeof input?.sessionID === "string" ? input.sessionID.trim() : "";
      if (!sessionID) return;
      const policy = await policyForSession(roots, sessionID);
      if (!policy || policy.mode === "supervised") return;
      const shellEnabled = policy.operations.includes("shell");
      const packs = commandPackInstructions(policy.packs ?? []);
      const lines = [
        "## Autonomy policy for this session",
        "",
        `Execution mode: ${policy.mode}.`,
        `Pre-authorized operations: ${policy.operations.join(", ") || "(none)"}.`,
        policy.mode === "fully"
          ? "Unauthorized operations are blocked automatically; do not attempt to bypass the policy."
          : "Unauthorized operations may wait for the user or be blocked; do not attempt to bypass the policy.",
        shellEnabled
          ? "Shell commands are pre-authorized only when the entire command string matches one of these patterns:"
          : packs.length > 0
            ? ""
            : "Shell commands are not pre-authorized in this session. Do not attempt to run shell commands unless the policy changes.",
      ].filter((line, index) => line || index < 2);
      if (shellEnabled) {
        if (policy.allowedCommands.length > 0) {
          for (const pattern of policy.allowedCommands) lines.push(`- ${pattern}`);
        } else {
          lines.push("- (no patterns configured; shell commands will be denied)");
        }
        lines.push("If no allowed pattern fits the command you need, do not try to work around the restriction; use another authorized approach or report the limitation.");
      }
      lines.push(...packs);
      lines.push(`Pre-authorized directories: ${policy.allowedDirectories.join(", ") || "(none)"}.`);
      if (policy.writablePaths) {
        lines.push(`Files may be created or changed only in: ${policy.writablePaths.join(", ") || "(nowhere)"}. Everything else is read-only.`);
      }
      lines.push(
        policy.allowQuestions
          ? "If a question is needed, the first/recommended option is answered automatically."
          : "Do not ask interactive questions; they will not be answered automatically.",
      );
      appendAgentInstructions(output.system, createInstructionSection("autonomy-policy", lines.join("\n")));
    },

    event: async ({ event }: { event?: { type?: string; properties?: unknown } }): Promise<void> => {
      const type = event?.type ?? "";
      if (!isRecord(event?.properties)) return;

      if (type === "session.idle" && typeof event.properties.sessionID === "string" && conversations.delete(event.properties.sessionID)) {
        denials.delete(event.properties.sessionID);
        return;
      }

      if (type === "permission.asked" || type === "permission.v2.asked") {
        const properties = event.properties as PermissionV2EventProperties;
        const sessionID = typeof properties.sessionID === "string" ? properties.sessionID.trim() : "";
        const requestID = typeof properties.id === "string" ? properties.id.trim() : "";
        const raw = properties as Record<string, unknown>;
        const action = typeof raw.action === "string"
          ? raw.action.trim()
          : typeof raw.permission === "string"
            ? raw.permission.trim()
            : "";
        if (!sessionID || !requestID || !action) return;
        const policy = await policyForSession(roots, sessionID);
        if (!policy || policy.mode === "supervised") return;
        const resourceValues = Array.isArray(raw.resources) ? raw.resources : Array.isArray(raw.patterns) ? raw.patterns : [];
        const resources = resourceValues.flatMap((entry) => (typeof entry === "string" && entry.trim() ? [entry.trim()] : []));
        const metadata = isRecord(properties.metadata) ? properties.metadata : {};
        const root = roots[0] ?? "";
        const source = isRecord(raw.source) ? raw.source : isRecord(raw.tool) ? raw.tool : {};
        const callID = typeof source.callID === "string" ? source.callID : "";
        const call = commands.get(`${sessionID}:${callID}`);
        let decision;
        try {
          decision = evaluateAutonomyPermission(policy, {
            type: action,
            pattern: resources,
            ...(typeof properties.message === "string" ? { title: properties.message } : {}),
            metadata: {
              ...metadata,
              ...(resources.length ? { resources, patterns: resources, directories: resources } : {}),
              ...(call && action === "bash" ? call : {}),
            },
          }, root);
        } catch {
          return;
        }
        if (decision.action === "ask") return;
        // A bare refusal ends the whole turn and says nothing to the person. With
        // the reason, the model goes on without the operation, up to a limit.
        let message: string | undefined;
        if (decision.action === "deny") {
          if (!policy.executionId) conversations.add(sessionID);
          const count = (denials.get(sessionID) ?? 0) + 1;
          denials.set(sessionID, count);
          if (count <= MAX_DENIAL_FEEDBACK) message = autonomyDenialFeedback(decision);
        }
        const replied = await replyToV2Permission({
          serverUrl: factoryInput?.serverUrl,
          sessionID,
          requestID,
          reply: decision.action === "allow" ? "once" : "reject",
          ...(message ? { message } : {}),
          directory: root || undefined,
        });
        if (policy.executionId) {
          await appendAutonomyJournalLine(root, policy.executionId, {
            at: Date.now(),
            executionId: policy.executionId,
            type: "permission.decision",
            ...(policy.taskId ? { taskId: policy.taskId } : {}),
            data: {
              sessionID,
              permission: action,
              operation: decision.operation,
              decision: decision.action,
              reason: decision.reason,
              paths: decision.paths,
              ...denialDetail(decision),
              replied,
            },
          });
        }
        return;
      }

      if (type !== "question.asked" && type !== "question.v2.asked") return;
      const properties = event.properties as QuestionEventProperties;
      const sessionID = typeof properties.sessionID === "string" ? properties.sessionID.trim() : "";
      const requestID = typeof properties.id === "string" ? properties.id.trim() : "";
      if (!sessionID || !requestID) return;
      const policy = await policyForSession(roots, sessionID);
      if (!policy?.allowQuestions) return;
      const answers = autoQuestionAnswers(properties.questions);
      if (answers.length === 0 || answers.some((answer) => answer.length === 0)) return;
      const root = roots[0] ?? "";
      const replied = await replyToQuestion({
        serverUrl: factoryInput?.serverUrl,
        eventType: type,
        sessionID,
        requestID,
        answers,
        directory: root || undefined,
      });
      if (policy.executionId) {
        await appendAutonomyJournalLine(root, policy.executionId, {
          at: Date.now(),
          executionId: policy.executionId,
          type: "question.auto_answered",
          ...(policy.taskId ? { taskId: policy.taskId } : {}),
          data: {
            sessionID,
            requestID,
            questions: Array.isArray(properties.questions) ? properties.questions.length : 0,
            answered: replied,
          },
        });
      }
    },

    "tool.execute.before": async (
      input: { tool: string; sessionID: string; callID?: string },
      output?: { args?: unknown },
    ): Promise<void> => {
      if (!input?.sessionID) return;
      if (input.tool === "bash" && input.callID && isRecord(output?.args) && typeof output.args.command === "string") {
        if (commands.size >= MAX_KNOWN_COMMANDS) commands.delete(commands.keys().next().value!);
        commands.set(`${input.sessionID}:${input.callID}`, { command: output.args.command, workdir: output.args.workdir });
      }
      const policy = await policyForSession(roots, input.sessionID);
      if (!policy) return;
      const root = roots[0] ?? "";
      const args = output?.args;
      const forbidden = policy.mode === "supervised" ? null : forbiddenToolTarget(policy, input.tool, args, root);
      if (forbidden) {
        if (policy.executionId) {
          await appendAutonomyJournalLine(root, policy.executionId, {
            at: Date.now(),
            executionId: policy.executionId,
            type: "permission.decision",
            ...(policy.taskId ? { taskId: policy.taskId } : {}),
            data: {
              sessionID: input.sessionID,
              permission: input.tool,
              operation: "write",
              decision: "deny",
              reason: "target is read-only in this execution",
              paths: [forbidden],
            },
          });
        }
        throw new Error(`Blocked by the autonomy policy: ${forbidden} is read-only in this execution. Write only in ${policy.writablePaths?.join(", ") || "(nowhere)"}.`);
      }
      const refused = refusedToolCall(policy, input.tool, args, root);
      if (refused) {
        if (policy.executionId) {
          await appendAutonomyJournalLine(root, policy.executionId, {
            at: Date.now(),
            executionId: policy.executionId,
            type: "permission.decision",
            ...(policy.taskId ? { taskId: policy.taskId } : {}),
            data: {
              sessionID: input.sessionID,
              permission: input.tool,
              operation: refused.operation,
              decision: "deny",
              reason: refused.reason,
              paths: refused.paths,
              ...denialDetail(refused),
            },
          });
        }
        throw new Error(refused.message);
      }
      if (!policy.executionId) return;
      const skillName = input.tool === "skill"
        && args && typeof args === "object" && !Array.isArray(args)
        && typeof (args as Record<string, unknown>).name === "string"
        ? String((args as Record<string, unknown>).name).trim().slice(0, 200)
        : "";
      await appendAutonomyJournalLine(root, policy.executionId, {
        at: Date.now(),
        executionId: policy.executionId,
        type: "tool.started",
        ...(policy.taskId ? { taskId: policy.taskId } : {}),
        data: {
          sessionID: input.sessionID,
          tool: input.tool,
          ...(skillName ? { skill: skillName } : {}),
        },
      });
    },
  };
};

