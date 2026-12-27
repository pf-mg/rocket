import type {
  ScheduledTaskBatch,
  ScheduledTaskFallbackCode,
  ScheduledTaskModel,
  ScheduledTaskPolicy,
  ScheduledTaskPolicyChange,
  ScheduledTaskPolicyDelta,
} from "@openwork/types/scheduled-tasks";

import {
  autonomyPolicyFromConfig,
  isPathInside,
  type AutonomyConfig,
} from "../autonomy-policy.js";
import type { AutonomyTurnErrorDetail } from "../execution-runner.js";

export function modelKey(model: Pick<ScheduledTaskModel, "providerID" | "modelID">): string {
  return `${model.providerID}/${model.modelID}`;
}

/** Policy a scheduled task would receive from the workspace configuration today. */
export function workspaceTaskPolicy(
  config: AutonomyConfig,
  mode: "semi" | "fully",
  workspaceRoot: string,
): ScheduledTaskPolicy {
  const policy = autonomyPolicyFromConfig(config, mode, workspaceRoot);
  return {
    operations: policy.operations.map((entry) => entry.toLowerCase()),
    allowedDirectories: policy.allowedDirectories,
    artifactTypes: policy.artifactTypes,
    allowedCommands: policy.allowedCommands,
    allowQuestions: policy.allowQuestions,
  };
}

function intersect(left: string[], right: string[]): string[] {
  return left.filter((entry) => right.includes(entry));
}

function intersectDirectories(left: string[], right: string[]): string[] {
  const result = new Set<string>();
  for (const a of left) {
    for (const b of right) {
      if (isPathInside(b, a)) result.add(a);
      else if (isPathInside(a, b)) result.add(b);
    }
  }
  return [...result];
}

/** The result authorizes only what both policies authorize. */
export function restrictPolicy(left: ScheduledTaskPolicy, right: ScheduledTaskPolicy): ScheduledTaskPolicy {
  const artifactTypes = left.artifactTypes.includes("any")
    ? right.artifactTypes
    : right.artifactTypes.includes("any") ? left.artifactTypes : intersect(left.artifactTypes, right.artifactTypes);
  return {
    operations: intersect(left.operations, right.operations),
    allowedDirectories: intersectDirectories(left.allowedDirectories, right.allowedDirectories),
    artifactTypes,
    allowedCommands: intersect(left.allowedCommands, right.allowedCommands),
    allowQuestions: left.allowQuestions && right.allowQuestions,
  };
}

const WEB_OPERATIONS = ["web", "browser"];

/** A batch reaches the internet only when the person turned that on. */
export function batchPolicy(policy: ScheduledTaskPolicy, batch: Pick<ScheduledTaskBatch, "allowWeb"> | null): ScheduledTaskPolicy {
  return batch?.allowWeb === false
    ? { ...policy, operations: policy.operations.filter((entry) => !WEB_OPERATIONS.includes(entry)) }
    : policy;
}

/** What `wider` authorizes and `narrower` does not. */
function policyDelta(wider: ScheduledTaskPolicy, narrower: ScheduledTaskPolicy): ScheduledTaskPolicyDelta {
  const without = (left: string[], right: string[]) => left.filter((entry) => !right.includes(entry));
  return {
    operations: without(wider.operations, narrower.operations),
    allowedDirectories: wider.allowedDirectories.filter((entry) => !narrower.allowedDirectories.some((root) => isPathInside(root, entry))),
    artifactTypes: narrower.artifactTypes.includes("any") ? [] : without(wider.artifactTypes, narrower.artifactTypes),
    // The list means nothing while commands are not authorized.
    allowedCommands: !wider.operations.includes("shell") ? []
      : narrower.operations.includes("shell") ? without(wider.allowedCommands, narrower.allowedCommands) : wider.allowedCommands,
  };
}

/** Null while the task has the permissions the workspace gives today. */
export function policyChange(
  approved: ScheduledTaskPolicy,
  current: ScheduledTaskPolicy,
  batch: Pick<ScheduledTaskBatch, "allowWeb"> | null,
): ScheduledTaskPolicyChange | null {
  const [before, after] = [batchPolicy(approved, batch), batchPolicy(current, batch)];
  const added = policyDelta(after, before);
  const removed = policyDelta(before, after);
  const changed = [added, removed].some((delta) => Object.values(delta).some((entries) => entries.length > 0));
  return changed ? { current, added, removed } : null;
}

const QUOTA = /quota|insufficient[_ ](?:quota|funds|balance|credits?)|billing|out of credits?|credit balance|rate.?limit|usage limit|too many requests|limit reached/i;
const CREDENTIAL = /unauthori[sz]ed|invalid.{0,12}(?:api.?key|token|credential)|(?:api.?key|credential)s?.{0,20}(?:invalid|missing|expired|revoked|not (?:set|found))|authentication/i;
const MODEL_MISSING = /model.{0,80}(?:not found|does not exist|doesn't exist|not available|is not supported|no longer|decommissioned|deprecated)|(?:unknown|no such|invalid) model|model_not_found|ProviderModelNotFound/i;
const CONNECTION = /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|fetch failed|unable to connect|cannot connect|failed to connect|connection (?:refused|reset|error|closed|timed out)|socket (?:hang up|connection)|service unavailable|bad gateway|gateway time-?out|overloaded|provider is (?:down|unavailable)/i;

/**
 * Tells an unavailable model from every other failure. Only the four cases
 * returned here may hand the run over to the fallback model.
 */
export function classifyModelUnavailability(
  detail: AutonomyTurnErrorDetail | null,
): { code: Exclude<ScheduledTaskFallbackCode, "policy_blocked">; message: string } | null {
  if (!detail) return null;
  const message = detail.message;
  if (detail.name === "MessageAbortedError"
    || detail.name === "ContextOverflowError"
    || detail.name === "MessageOutputLengthError"
    || detail.name === "StructuredOutputError"
    || detail.name === "EnginePromptError"
    || detail.name === "EngineNotStarted") return null;
  const text = `${message}\n${detail.body ?? ""}`;
  const status = detail.statusCode;
  if (detail.name === "ProviderAuthError" || status === 401) return { code: "credential_rejected", message };
  if (detail.name === "ProviderModelNotFoundError") return { code: "model_removed", message };
  if (status === 402 || status === 429) return { code: "quota_exhausted", message };
  if ((status === 404 || status === 410 || status === 400 || status === null) && MODEL_MISSING.test(text)) {
    return { code: "model_removed", message };
  }
  if (status === 404 || status === 410) return { code: "model_removed", message };
  if ((status === 403 || status === null) && QUOTA.test(text)) return { code: "quota_exhausted", message };
  if ((status === 403 || status === null) && CREDENTIAL.test(text)) return { code: "credential_rejected", message };
  if (status !== null && (status >= 500 || status === 408)) return { code: "server_unavailable", message };
  if (status === null && CONNECTION.test(text)) return { code: "server_unavailable", message };
  // The engine only retries transient provider failures, so an endless retry is
  // an unavailable provider even when the message says nothing recognizable.
  if (detail.name === "ProviderRetryTimeout") return { code: "server_unavailable", message };
  return null;
}
