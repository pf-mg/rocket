// Pending permissions, questions, and todos for the selected session:
// query-cache subscriptions, snapshot seeding, and reply handlers.
// Extracted verbatim from session-route.tsx (cluster had no readers of its
// internals besides the JSX).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { unwrap } from "@/app/lib/opencode";
import type { OpenworkAutonomyPermissionDecision, OpenworkServerClient } from "@/app/lib/openwork-server";
import type { Client, PendingPermission, PendingQuestion, TodoItem } from "@/app/types";
import { t } from "@/i18n";
import { getReactQueryClient } from "@/react-app/infra/query-client";
import { useQueryCacheArrayState, useQueryCacheState } from "@/react-app/infra/query-cache-state";
import { describeRouteError } from "@/react-app/shell/route-workspaces";
import { isScheduledRunSession } from "../../scheduled-tasks/scheduled-tasks-store";
import { useSessionActivityStore } from "../status/session-activity-store";
import { useWorkspaceMaybe } from "@/react-app/shell/workspace-provider";
import {
  permissionKey,
  questionKey,
  seedPermissionState,
  seedQuestionState,
  todoKey,
} from "./session-sync";

const emptyPendingPermissions: PendingPermission[] = [];
const emptyPendingQuestions: PendingQuestion[] = [];
const emptyTodos: TodoItem[] = [];
const MAX_EXPLAINED_REFUSALS = 10;
const REFUSAL_WINDOW_MS = 10 * 60_000;

/** Rocket answers the requests of a scheduled run by its policy, in well under a second. */
const SCHEDULED_RUN_GRACE_MS = 3_000;

/** Whether the person should be asked now, and otherwise when to look again. */
export function permissionWait(permission: Pick<PendingPermission, "sessionID" | "receivedAt">, now: number): number {
  if (!isScheduledRunSession(permission.sessionID)) return 0;
  return Math.max(0, permission.receivedAt + SCHEDULED_RUN_GRACE_MS - now);
}

/** First request that is really waiting for the person, not for the policy. */
function useAnswerablePermission(permissions: readonly PendingPermission[]): PendingPermission | null {
  const [, lookAgain] = useState(0);
  const now = Date.now();
  const active = permissions.find((permission) => permissionWait(permission, now) === 0) ?? null;
  const wait = active ? 0 : Math.min(...permissions.map((permission) => permissionWait(permission, now)));
  useEffect(() => {
    if (!wait || !Number.isFinite(wait)) return;
    const timer = setTimeout(() => lookAgain((value) => value + 1), wait);
    return () => clearTimeout(timer);
  }, [wait]);
  return active;
}

export type UseSessionInteractionsInput = {
  client: Client | null;
  workspaceId: string;
  sessionId: string | null;
  permissionSessionIds?: string[];
  workspaceRoot: string;
  openworkServerClient?: OpenworkServerClient | null;
};

export function useSessionInteractions(input: UseSessionInteractionsInput) {
  const { client, workspaceId, sessionId, workspaceRoot } = input;
  const workspaceContext = useWorkspaceMaybe();
  const openworkServerClient = input.openworkServerClient ?? workspaceContext?.openworkServerClient ?? null;

  const [permissionReplyBusy, setPermissionReplyBusy] = useState(false);
  const permissionReplyBusyRef = useRef(false);
  const [questionReplyBusy, setQuestionReplyBusy] = useState(false);
  const questionReplyBusyRef = useRef(false);

  const requestedPermissionSessionIdsKey = (input.permissionSessionIds ?? []).join("\u0000");
  const permissionSessionIds = useMemo(() => {
    if (!sessionId) return [];
    const requested = requestedPermissionSessionIdsKey ? requestedPermissionSessionIdsKey.split("\u0000") : [];
    return Array.from(new Set([sessionId, ...requested].map((id) => id.trim()).filter(Boolean)));
  }, [requestedPermissionSessionIdsKey, sessionId]);
  const permissionQueryKeys = useMemo(
    () => workspaceId ? permissionSessionIds.map((id) => permissionKey(workspaceId, id)) : [],
    [permissionSessionIds, workspaceId],
  );
  const cachedPermissions = useQueryCacheArrayState<PendingPermission>(
    permissionQueryKeys,
    emptyPendingPermissions,
  );
  const pendingPermissions = useMemo(
    () => [...cachedPermissions].sort((left, right) => left.receivedAt - right.receivedAt || left.id.localeCompare(right.id)),
    [cachedPermissions],
  );
  const questionQueryKey = useMemo(
    () => (workspaceId && sessionId ? questionKey(workspaceId, sessionId) : null),
    [sessionId, workspaceId],
  );
  const pendingQuestions = useQueryCacheState<PendingQuestion[]>(
    questionQueryKey,
    emptyPendingQuestions,
  );
  const todoQueryKey = useMemo(
    () => (workspaceId && sessionId ? todoKey(workspaceId, sessionId) : null),
    [sessionId, workspaceId],
  );
  const todos = useQueryCacheState<TodoItem[]>(todoQueryKey, emptyTodos);

  useEffect(() => {
    if (!client || !workspaceId || permissionSessionIds.length === 0) return;
    let cancelled = false;
    const directory = workspaceRoot || undefined;
    void (async () => {
      const snapshotStartedAt = Date.now();
      try {
        let legacyPermissions: Parameters<typeof seedPermissionState>[2] = [];
        let legacyReadSucceeded = false;
        try {
          legacyPermissions = unwrap(await client.permission.list({ directory }));
          legacyReadSucceeded = true;
        } catch {
          // Older/newer OpenCode permission APIs can fail independently.
        }

        const v2Reads = await Promise.all(permissionSessionIds.map(async (permissionSessionId) => {
          try {
            const permissions = unwrap(
              await client.v2.session.permission.list({ sessionID: permissionSessionId }),
            ).data;
            return { permissionSessionId, permissions, succeeded: true };
          } catch {
            return { permissionSessionId, permissions: [], succeeded: false };
          }
        }));

        if (cancelled) return;
        for (const read of v2Reads) {
          if (!legacyReadSucceeded && !read.succeeded) continue;
          seedPermissionState(
            workspaceId,
            read.permissionSessionId,
            [...legacyPermissions, ...read.permissions],
            { snapshotStartedAt },
          );
        }
      } catch {
        // Keep event-synced permission state if the snapshot read fails.
        // Hiding a pending approval can block the running task.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, permissionSessionIds, workspaceId, workspaceRoot]);

  useEffect(() => {
    if (!client || !workspaceId || !sessionId) return;
    let cancelled = false;
    const directory = workspaceRoot || undefined;
    void (async () => {
      const snapshotStartedAt = Date.now();
      try {
        const list = unwrap(await client.question.list({ directory }));
        if (!cancelled) {
          seedQuestionState(workspaceId, sessionId, list, { snapshotStartedAt });
        }
      } catch {
        // Keep event-synced question state if the snapshot read fails.
        // Hiding a pending question can block the running task.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, sessionId, workspaceId, workspaceRoot]);

  const activePermission = useAnswerablePermission(pendingPermissions);
  /** When the policy refused something on its own. */
  const refusalsRef = useRef<number[]>([]);
  const respondPermission = useCallback(
    async (requestID: string, reply: "once" | "always" | "reject", message?: string) => {
      if (!client || !workspaceId || !sessionId) return;
      if (permissionReplyBusyRef.current) return;
      permissionReplyBusyRef.current = true;
      setPermissionReplyBusy(true);
      try {
        const pendingPermission = pendingPermissions.find((permission) => permission.id === requestID);
        if (pendingPermission?.evaluation) {
          // A development-only proof request has no engine-side request to answer.
        } else if (pendingPermission?.protocol === "v2") {
          const result = await client.v2.session.permission.reply({
            sessionID: pendingPermission.sessionID,
            requestID,
            reply,
            ...(message ? { message } : {}),
          });
          if (result.error !== undefined) unwrap(result);
        } else {
          unwrap(
            await client.permission.reply({
              requestID,
              reply,
              ...(message ? { message } : {}),
              directory: workspaceRoot || undefined,
            }),
          );
        }
        for (const permissionSessionId of permissionSessionIds) {
          getReactQueryClient().setQueryData<PendingPermission[]>(
            permissionKey(workspaceId, permissionSessionId),
            (current = []) => current.filter((permission) => permission.id !== requestID),
          );
        }
        if (pendingPermission) {
          useSessionActivityStore.getState().setWaitingRequest(
            workspaceId,
            pendingPermission.sessionID,
            "permission",
            requestID,
            false,
          );
        }
      } catch (error) {
        toast.error(t("app.error_request_failed"), {
          description: describeRouteError(error),
        });
      } finally {
        permissionReplyBusyRef.current = false;
        setPermissionReplyBusy(false);
      }
    },
    [client, pendingPermissions, permissionSessionIds, sessionId, workspaceId, workspaceRoot],
  );

  // Safety net for autonomous chat modes: the engine plugin may not see a
  // permission event (or may be running an older build). Ask the server to
  // evaluate the session policy and resolve authorized/blocked asks without
  // showing the approval card.
  useEffect(() => {
    if (!openworkServerClient || !workspaceId) return;
    const candidates = pendingPermissions.filter((permission) => !permission.evaluation);
    if (candidates.length === 0) return;
    let cancelled = false;
    const isPending = (permission: PendingPermission) => getReactQueryClient()
      .getQueryData<PendingPermission[]>(permissionKey(workspaceId, permission.sessionID))
      ?.some((entry) => entry.id === permission.id);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          // The engine drops every open request of the session along with a
          // refused one, so what is authorized is answered first.
          let answer: { candidate: PendingPermission; result: OpenworkAutonomyPermissionDecision } | null = null;
          for (const candidate of candidates) {
            if (cancelled) return;
            if (!isPending(candidate)) continue;
            const result = await openworkServerClient.decideSessionPermission(
              workspaceId,
              candidate.sessionID,
              candidate.id,
              {
                type: candidate.permission,
                patterns: candidate.patterns,
                metadata: candidate.metadata,
              },
            );
            if (result.decision === "allow") {
              answer = { candidate, result };
              break;
            }
            if (result.decision === "deny") answer ??= { candidate, result };
          }
          if (!answer || !isPending(answer.candidate)) return;
          const { candidate, result } = answer;
          if (result.decision === "allow") return await respondPermission(candidate.id, "once");
          // With the reason the model goes on without the operation. A bare
          // refusal ends the turn, which stops a model that keeps insisting.
          const now = Date.now();
          refusalsRef.current = refusalsRef.current.filter((at) => now - at < REFUSAL_WINDOW_MS);
          refusalsRef.current.push(now);
          await respondPermission(
            candidate.id,
            "reject",
            refusalsRef.current.length <= MAX_EXPLAINED_REFUSALS ? result.feedback : undefined,
          );
        } catch {
          // Leave the card for a manual decision when the evaluation fails.
        }
      })();
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [openworkServerClient, pendingPermissions, respondPermission, workspaceId]);

  const activeQuestion = pendingQuestions[0] ?? null;
  // `answers: null` dismisses the question without answering it. The engine
  // then ends the turn and waits for the next message.
  const respondQuestion = useCallback(
    async (requestID: string, answers: string[][] | null) => {
      if (!client || !workspaceId || !sessionId) return;
      if (questionReplyBusyRef.current) return;
      questionReplyBusyRef.current = true;
      setQuestionReplyBusy(true);
      try {
        const pendingQuestion = pendingQuestions.find((question) => question.id === requestID);
        if (pendingQuestion?.protocol === "v2") {
          const target = { sessionID: pendingQuestion.sessionID, requestID };
          const result = answers === null
            ? await client.v2.session.question.reject(target)
            : await client.v2.session.question.reply({ ...target, questionV2Reply: { answers } });
          if (result.error !== undefined) unwrap(result);
        } else {
          const target = { requestID, directory: workspaceRoot || undefined };
          unwrap(
            answers === null
              ? await client.question.reject(target)
              : await client.question.reply({ ...target, answers }),
          );
        }
        getReactQueryClient().setQueryData<PendingQuestion[]>(
          questionKey(workspaceId, sessionId),
          (current = []) => current.filter((question) => question.id !== requestID),
        );
      } catch (error) {
        toast.error(t("app.error_request_failed"), {
          description: describeRouteError(error),
        });
      } finally {
        questionReplyBusyRef.current = false;
        setQuestionReplyBusy(false);
      }
    },
    [client, pendingQuestions, sessionId, workspaceId, workspaceRoot],
  );

  useEffect(() => {
    if (!openworkServerClient || !workspaceId) return;
    const candidate = pendingQuestions[0];
    if (!candidate) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const current = getReactQueryClient()
          .getQueryData<PendingQuestion[]>(questionKey(workspaceId, candidate.sessionID))
          ?.some((question) => question.id === candidate.id);
        if (cancelled || !current) return;
        try {
          const result = await openworkServerClient.answerSessionQuestion(
            workspaceId,
            candidate.sessionID,
            candidate.id,
            { questions: candidate.questions },
          );
          if (!result.answers) return;
          const stillPending = getReactQueryClient()
            .getQueryData<PendingQuestion[]>(questionKey(workspaceId, candidate.sessionID))
            ?.some((question) => question.id === candidate.id);
          if (!stillPending) return;
          await respondQuestion(candidate.id, result.answers);
        } catch {
          // Leave the question for a manual answer when evaluation fails.
        }
      })();
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [openworkServerClient, pendingQuestions, respondQuestion, workspaceId]);

  return {
    activePermission,
    permissionReplyBusy,
    respondPermission,
    activeQuestion,
    questionReplyBusy,
    respondQuestion,
    todos,
  };
}
