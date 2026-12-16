import type { RagChunkLocator, RagChunkingConfig } from "./types.js";

export type RagChunkDraft = {
  ordinal: number;
  text: string;
  locator: RagChunkLocator | null;
};

export type RagSegment = {
  text: string;
  locator?: RagChunkLocator;
};

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Splits extracted segments into overlapping chunks bounded by approximate
 * token counts (4 characters per token). Structure is preserved by segment:
 * pages, slides, sheets and headings become locators.
 */
export function chunkSegments(
  segments: RagSegment[],
  config: RagChunkingConfig,
): RagChunkDraft[] {
  const targetChars = Math.max(64, config.targetTokens * 4);
  const overlapChars = Math.min(Math.max(0, config.overlapTokens * 4), Math.floor(targetChars / 2));
  const chunks: RagChunkDraft[] = [];
  let ordinal = 0;

  const push = (text: string, locator: RagChunkLocator | null) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    chunks.push({ ordinal, text: trimmed, locator });
    ordinal += 1;
  };

  for (const segment of segments) {
    const normalized = segment.text.replace(/\r\n?/g, "\n").trim();
    if (!normalized) continue;
    const locator = segment.locator ?? null;
    if (normalized.length <= targetChars) {
      push(normalized, locator);
      continue;
    }

    // Prefer splitting on line/paragraph boundaries when possible.
    let start = 0;
    while (start < normalized.length) {
      const hardEnd = Math.min(normalized.length, start + targetChars);
      let end = hardEnd;
      if (hardEnd < normalized.length) {
        const probe = normalized.slice(Math.max(start + Math.floor(targetChars * 0.5), start), hardEnd);
        const lastBreak = Math.max(probe.lastIndexOf("\n\n"), probe.lastIndexOf("\n"), probe.lastIndexOf(". "));
        if (lastBreak > 0) {
          end = Math.max(start + Math.floor(targetChars * 0.5), start + Math.floor(targetChars * 0.5) + lastBreak + 1);
        }
      }
      const slice = normalized.slice(start, end);
      push(slice, locator);
      if (end >= normalized.length) break;
      const nextStart = Math.max(end - overlapChars, start + 1);
      start = nextStart > end ? end : nextStart;
    }
  }
  return chunks;
}
