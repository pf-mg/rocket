import type { OpenworkSessionSnapshot } from "@/app/lib/openwork-server";

/**
 * Instructions and tools alone take about 14 thousand tokens, so a smaller
 * context leaves little or no room for the conversation.
 */
export const RECOMMENDED_CONTEXT_TOKENS = 32_768;
/** Share of the context from which the indicator calls for attention. */
export const CONTEXT_NEARLY_FULL_RATIO = 0.8;

type SnapshotMessage = OpenworkSessionSnapshot["messages"][number];
type UsageMessage = Pick<SnapshotMessage, "info">;

export type ContextUsage = {
  /** Tokens reported for the latest turn; null when not known yet. */
  usedTokens: number | null;
  /** The conversation was compacted and no response came after it. */
  compacted: boolean;
};

/**
 * Reads how much context the latest turn used, as reported by the engine. A
 * turn can hold several requests, and some local models leave the tools out of
 * the follow-up ones, so the largest is what the next message has to fit with.
 */
export function readContextUsage(
  messages: readonly UsageMessage[],
  revertMessageId?: string | null,
): ContextUsage {
  const revertIndex = revertMessageId
    ? messages.findIndex((message) => message.info.id === revertMessageId)
    : -1;
  const visible = revertIndex >= 0 ? messages.slice(0, revertIndex) : messages;
  let largest = 0;
  for (let index = visible.length - 1; index >= 0; index -= 1) {
    const info = visible[index]?.info;
    if (!info) continue;
    if (info.role !== "assistant") {
      if (largest > 0) break;
      continue;
    }
    // A summary's tokens measure the request that produced it, not the
    // shorter conversation left behind.
    if (info.summary === true) {
      if (info.error) continue;
      if (largest > 0) break;
      return { usedTokens: null, compacted: true };
    }
    const tokens = info.tokens;
    if (!tokens) continue;
    const used = tokens.total
      || tokens.input + tokens.output + (tokens.cache?.read ?? 0) + (tokens.cache?.write ?? 0);
    largest = Math.max(largest, used);
  }
  return { usedTokens: largest > 0 ? largest : null, compacted: false };
}

/** Context limit declared by the provider catalog; null when not declared. */
export function readCatalogContextLimit(
  model: { limit?: { context?: number; input?: number } } | null | undefined,
): number | null {
  const limit = model?.limit;
  if (limit?.input && limit.input > 0) return limit.input;
  return limit?.context && limit.context > 0 ? limit.context : null;
}

export type ContextStatus = {
  percent: number | null;
  tooSmall: boolean;
  nearlyFull: boolean;
};

export function describeContextStatus(usedTokens: number | null, limitTokens: number | null): ContextStatus {
  const ratio = usedTokens !== null && limitTokens ? usedTokens / limitTokens : null;
  return {
    percent: ratio === null ? null : Math.min(100, Math.round(ratio * 100)),
    tooSmall: limitTokens !== null && limitTokens < RECOMMENDED_CONTEXT_TOKENS,
    nearlyFull: ratio !== null && ratio >= CONTEXT_NEARLY_FULL_RATIO,
  };
}
