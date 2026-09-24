import { recordAudit } from "../audit.js";
import type { EnvService } from "../env-file.js";
import { ApiError } from "../errors.js";
import { selectPrimaryCredentialEnvName } from "../managed-provider-auth.js";
import {
  readEffectiveRuntimeOpencodeConfig,
  runtimeProviderMap,
} from "../runtime-opencode-config-store.js";
import type { ServerConfig, TokenScope, WorkspaceInfo } from "../types.js";
import { shortId } from "../utils.js";
import { addRoute, type RequestContext, type Route } from "./registry.js";

type JsonResponse = (data: unknown, status?: number) => Response;

interface RegisterTranscribeRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  env: EnvService;
  jsonResponse: JsonResponse;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
  resolveWorkspace: (config: ServerConfig, id: string) => Promise<WorkspaceInfo>;
  resolveMaxUploadBytes: () => number;
}

const TRANSCRIBE_FETCH_TIMEOUT_MS = 10 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function optionalText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export type SttProviderSelection = {
  providerId: string;
  modelId: string;
  baseURL: string;
  envNames: string[];
};

function providerAudioModelIds(provider: Record<string, unknown>): string[] {
  const models = isRecord(provider["models"]) ? provider["models"] : {};
  const ids: string[] = [];
  for (const [id, model] of Object.entries(models)) {
    if (!isRecord(model)) continue;
    const modalities = isRecord(model["modalities"]) ? model["modalities"] : null;
    const input = modalities ? stringList(modalities["input"]).map((entry) => entry.toLowerCase()) : [];
    if (input.includes("audio") && !input.includes("text")) ids.push(id);
  }
  return ids.sort();
}

function providerBaseURL(provider: Record<string, unknown>): string | null {
  const options = isRecord(provider["options"]) ? provider["options"] : {};
  const baseURL = options["baseURL"];
  if (typeof baseURL === "string" && baseURL.trim()) return baseURL.trim().replace(/\/+$/, "");
  const api = provider["api"];
  if (typeof api === "string" && api.trim()) return api.trim().replace(/\/+$/, "");
  return null;
}

/**
 * Pick the STT provider (and model) for a transcription request. An explicit
 * providerId/model wins; otherwise the first provider (sorted, deterministic)
 * with an audio-in/text-out-only model. Returns null when the workspace has
 * no STT provider at all. Pure — unit tested directly.
 */
export function selectSttProvider(
  providers: Record<string, Record<string, unknown>>,
  requested?: { providerId?: string; model?: string },
): SttProviderSelection | null {
  const requestedProviderId = (requested?.providerId ?? "").trim();
  const requestedModel = (requested?.model ?? "").trim();

  if (requestedProviderId) {
    const provider = providers[requestedProviderId];
    if (!provider) return null;
    const baseURL = providerBaseURL(provider);
    if (!baseURL) return null;
    const audioModels = providerAudioModelIds(provider);
    if (audioModels.length === 0) return null;
    const modelId = requestedModel || audioModels[0]!;
    if (requestedModel && !audioModels.includes(requestedModel)) return null;
    return {
      providerId: requestedProviderId,
      modelId,
      baseURL,
      envNames: stringList(provider["env"]),
    };
  }

  for (const providerId of Object.keys(providers).sort()) {
    const provider = providers[providerId]!;
    const baseURL = providerBaseURL(provider);
    if (!baseURL) continue;
    const audioModels = providerAudioModelIds(provider);
    if (audioModels.length === 0) continue;
    const modelId = requestedModel && audioModels.includes(requestedModel)
      ? requestedModel
      : audioModels[0]!;
    if (requestedModel && !audioModels.includes(requestedModel)) continue;
    return { providerId, modelId, baseURL, envNames: stringList(provider["env"]) };
  }
  return null;
}

async function parseMultipartFormData(request: Request): Promise<FormData> {
  try {
    return await request.formData();
  } catch {
    throw new ApiError(400, "invalid_payload", "Malformed multipart/form-data");
  }
}

export function registerTranscribeRoutes(options: RegisterTranscribeRoutesOptions): void {
  const {
    routes,
    config,
    env,
    jsonResponse,
    requireClientScope,
    resolveWorkspace,
    resolveMaxUploadBytes,
  } = options;

  addRoute(routes, "POST", "/workspace/:id/transcribe", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);

    const contentType = ctx.request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      throw new ApiError(400, "invalid_payload", "Expected multipart/form-data");
    }
    const form = await parseMultipartFormData(ctx.request);
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError(400, "file_required", "Form field 'file' is required");
    }
    const maxBytes = resolveMaxUploadBytes();
    if (file.size > maxBytes) {
      throw new ApiError(413, "file_too_large", "File exceeds upload limit", { maxBytes, size: file.size });
    }

    const providers = runtimeProviderMap(await readEffectiveRuntimeOpencodeConfig(config, workspace.id));
    const selection = selectSttProvider(providers, {
      providerId: optionalText(form.get("providerId")),
      model: optionalText(form.get("model")),
    });
    if (!selection) {
      throw new ApiError(
        404,
        "no_stt_provider",
        "No speech-to-text provider in this workspace. Add one in Settings → Provedores de IA → Servidor institucional (Whisper).",
      );
    }

    // The credential lives in the server env store (written at Whisper
    // install time), never in opencode.json. Providers that declare no env
    // names are keyless: call them without an Authorization header. Keys
    // saved only to the engine vault predate this route: ask for a re-save
    // so both stores agree.
    const stored = await env.list();
    const values = new Map(stored.map((entry) => [entry.key, entry.value]));
    const primary = selection.envNames.length > 0
      ? selectPrimaryCredentialEnvName(selection.envNames, values.keys())
      : null;
    const credential = (primary ? values.get(primary) : undefined)?.trim() ?? "";
    if (!credential && selection.envNames.length > 0) {
      throw new ApiError(
        409,
        "stt_key_missing",
        "This STT provider has no API key in the server store. Re-enter it in Settings → Provedores de IA (Whisper install saves it).",
      );
    }

    const upstream = new FormData();
    upstream.append("file", file, file.name || "audio");
    upstream.append("model", selection.modelId);
    const language = optionalText(form.get("language"));
    if (language) upstream.append("language", language);

    let upstreamResponse: Response;
    try {
      const headers: Record<string, string> = {};
      if (credential) headers["Authorization"] = `Bearer ${credential}`;
      upstreamResponse = await fetch(`${selection.baseURL}/audio/transcriptions`, {
        method: "POST",
        headers,
        body: upstream,
        signal: AbortSignal.timeout(TRANSCRIBE_FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new ApiError(502, "transcribe_unreachable", "Could not reach the transcription server.");
    }

    const payload: unknown = await upstreamResponse.json().catch(() => null);
    if (!upstreamResponse.ok) {
      const detail = isRecord(payload) ? payload : null;
      throw new ApiError(
        502,
        "transcribe_failed",
        `Transcription provider returned ${upstreamResponse.status}.`,
        { status: upstreamResponse.status, detail },
      );
    }
    const text = isRecord(payload) && typeof payload["text"] === "string" ? payload["text"] : "";
    if (!text.trim()) {
      throw new ApiError(502, "transcribe_empty", "Transcription provider returned no text.", { payload });
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "workspace.stt.transcribe",
      target: `${selection.providerId}/${selection.modelId}`,
      summary: `Transcribed ${file.name || "audio"} (${file.size} bytes) via ${selection.providerId}`,
      timestamp: Date.now(),
    });

    return jsonResponse({ ok: true, text, model: selection.modelId, providerId: selection.providerId });
  });
}
