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
  evaluateAutonomyPermission,
  readAutonomySessionPolicy,
} from "../autonomy-policy.js";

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

/**
 * Pick the recommended answer for every question. The question tool presents
 * the recommended option first, so autonomous runs use that label.
 */
export function autoQuestionAnswers(questions: unknown): string[][] {
  if (!Array.isArray(questions)) return [];
  return questions.flatMap((question) => {
    if (!isRecord(question) || !Array.isArray(question.options)) return [];
    const first = question.options.find((option) => isRecord(option) && typeof option.label === "string" && option.label.trim());
    if (!isRecord(first) || typeof first.label !== "string") return [];
    return [[first.label.trim()]];
  });
}

async function replyToQuestion(input: {
  serverUrl: URL | string | undefined;
  eventType: string;
  sessionID: string;
  requestID: string;
  answers: string[][];
  directory?: string;
}): Promise<boolean> {
  if (!input.serverUrl) return false;
  try {
    const base = new URL(input.serverUrl.toString());
    const path = input.eventType.includes(".v2.")
      ? `/api/session/${encodeURIComponent(input.sessionID)}/question/${encodeURIComponent(input.requestID)}/reply`
      : `/question/${encodeURIComponent(input.requestID)}/reply`;
    const url = new URL(path, base);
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
      body: JSON.stringify({ answers: input.answers }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export const OpenWorkAutonomy = async (factoryInput?: PluginInputLike) => {
  const roots = workspaceRoots(factoryInput);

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
          },
        });
      }
    },

    event: async ({ event }: { event?: { type?: string; properties?: unknown } }): Promise<void> => {
      const type = event?.type ?? "";
      if (type !== "question.asked" && type !== "question.v2.asked") return;
      if (!isRecord(event?.properties)) return;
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
      input: { tool: string; sessionID: string },
      output?: { args?: unknown },
    ): Promise<void> => {
      if (!input?.sessionID) return;
      const policy = await policyForSession(roots, input.sessionID);
      if (!policy?.executionId) return;
      const root = roots[0] ?? "";
      const args = output?.args;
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

export default OpenWorkAutonomy;
