import { t } from "@/i18n";
import type { ComposerAttachment, ComposerDraft, ModelRef } from "@/app/types";

/**
 * Send-time guard for speech-to-text (Whisper) models.
 *
 * The agent loop only speaks chat/completions, so an STT-only model can never
 * drive a session: the engine POSTs to a route the STT server does not serve
 * and the user gets the provider's raw 404 (FastAPI: {"detail":"Not Found"}).
 * This guard fails fast with an actionable message instead.
 *
 * Detection is two-layered because the engine does not guarantee that model
 * modalities reach the frontend catalog:
 * 1. catalog entry (capabilities.input.audio, or raw modalities.input), and
 * 2. a local registry of provider IDs installed through the institutional
 *    server form with the Whisper flavor.
 */

const STT_PROVIDER_REGISTRY_KEY = "openwork.sttProviderIds";

const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "m4a",
  "aac",
  "wav",
  "flac",
  "ogg",
  "oga",
  "opus",
  "wma",
  "aiff",
  "aif",
  "amr",
]);

function readRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function readStorage(): string[] {
  try {
    const raw = window.localStorage.getItem(STT_PROVIDER_REGISTRY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function registerSttProviderId(providerId: string): void {
  const id = providerId.trim();
  if (!id) return;
  try {
    const next = new Set(readStorage());
    next.add(id);
    window.localStorage.setItem(STT_PROVIDER_REGISTRY_KEY, JSON.stringify([...next]));
  } catch {
    // Registry is best-effort; the catalog check still applies.
  }
}

export function isRegisteredSttProvider(providerId: string | null | undefined): boolean {
  const id = (providerId ?? "").trim();
  if (!id) return false;
  return readStorage().some((entry) => entry === id);
}

/** True when the catalog entry describes an audio-in / text-out-only model. */
export function isSttCatalogModel(model: unknown): boolean {
  const record = readRecord(model);
  if (!record) return false;
  const capabilities = readRecord(record["capabilities"]);
  const inputCaps = capabilities ? readRecord(capabilities["input"]) : null;
  if (inputCaps) {
    return inputCaps["audio"] === true && inputCaps["text"] !== true;
  }
  const modalities = readRecord(record["modalities"]);
  const inputModalities = modalities ? stringList(modalities["input"]).map((entry) => entry.toLowerCase()) : [];
  if (inputModalities.length > 0) {
    return inputModalities.includes("audio") && !inputModalities.includes("text");
  }
  return false;
}

function attachmentExtension(name: string): string {
  const base = name.split(/[?#]/, 1)[0] ?? "";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function attachmentIsAudio(attachment: Pick<ComposerAttachment, "mimeType" | "name">): boolean {
  if (attachment.mimeType.toLowerCase().startsWith("audio/")) return true;
  return AUDIO_EXTENSIONS.has(attachmentExtension(attachment.name));
}

export function draftHasAudioAttachment(draft: Pick<ComposerDraft, "attachments">): boolean {
  return draft.attachments.some((attachment) => attachmentIsAudio(attachment));
}

export type SttGuardInput = {
  model: ModelRef | null | undefined;
  /** providerCatalog[providerID][modelID]; optional — registry covers the rest. */
  catalogModel?: unknown;
  draft: Pick<ComposerDraft, "attachments" | "text" | "resolvedText">;
};

/**
 * Returns the blocking message when the selected model is STT-only,
 * or null when the send may proceed.
 *
 * NOTE: audio attachments do NOT release the block. The attachment pipeline
 * drops audio before it ever becomes a model-facing part (see
 * modelFacingAttachmentMime), and the agent loop only speaks
 * chat/completions — so audio + STT model fails exactly like text + STT
 * model. Revisit when a real transcribe-attachment path exists.
 */
export function checkSttModelBlock(input: SttGuardInput): string | null {
  const model = input.model;
  if (!model?.providerID || !model.modelID) return null;
  const fromCatalog = isSttCatalogModel(input.catalogModel);
  const fromRegistry = isRegisteredSttProvider(model.providerID);
  // Temporary diagnostics: shows exactly which signal fired (or missed) so a
  // real session can be classified from DevTools → Console. Remove once the
  // institutional STT rollout is stable.
  try {
    console.debug("[stt-guard]", {
      model: `${model.providerID}/${model.modelID}`,
      fromCatalog,
      fromRegistry,
      hasAudioAttachment: draftHasAudioAttachment(input.draft),
      blocked: fromCatalog || fromRegistry,
    });
  } catch {
    // Logging must never break the send path.
  }
  if (!fromCatalog && !fromRegistry) return null;
  const label = `${model.providerID}/${model.modelID}`;
  return t("session.stt_model_blocked", { model: label });
}
