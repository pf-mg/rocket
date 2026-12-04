/** @jsxImportSource react */
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, Server, XCircle } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/i18n";
import { registerSttProviderId } from "@/react-app/domains/session/surface/stt-guard";
import {
  credentialEnvNameForProvider,
  type LocalProviderInstallInput,
} from "./openai-image-extension";

export const CUSTOM_PROVIDER_EXAMPLE_URL = "http://192.0.2.10:8000/v1";

/** Existing OpenAI-compatible provider loaded into the form for editing. */
export type CustomProviderDraft = {
  id: string;
  name: string;
  baseURL: string;
  modelIds: string[];
  apiFlavor?: "chat" | "whisper";
};

export function slugifyCustomProviderId(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug;
}

export function normalizeCustomBaseURL(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function parseCustomModelIds(value: string): string[] {
  const seen = new Set<string>();
  for (const part of value.split(/[\n,]+/)) {
    const id = part.trim();
    if (id && !seen.has(id)) seen.add(id);
  }
  return [...seen];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readModelId(entry: unknown): string | null {
  if (typeof entry === "string") {
    const id = entry.trim();
    return id ? id : null;
  }
  if (!isRecord(entry)) return null;
  for (const key of ["id", "model", "model_name"]) {
    const value = entry[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/**
 * Normaliza GET {baseURL}/models nos dialetos OpenAI ({data:[{id}]})
 * e Pleiades legado ({models:[...]}). Entrada inválida → [].
 */
export function normalizeOpenAIModelList(payload: unknown): Array<{ id: string; name: string }> {
  if (Array.isArray(payload)) {
    const out: Array<{ id: string; name: string }> = [];
    for (const entry of payload) {
      const id = readModelId(entry);
      if (id) out.push({ id, name: id });
    }
    return out;
  }
  if (!isRecord(payload)) return [];
  const raw = Array.isArray(payload["data"])
    ? payload["data"]
    : Array.isArray(payload["models"])
      ? payload["models"]
      : null;
  if (!raw) return [];
  const out: Array<{ id: string; name: string }> = [];
  for (const entry of raw) {
    const id = readModelId(entry);
    if (!id) continue;
    const name = isRecord(entry) &&
      typeof entry["display_name"] === "string" && entry["display_name"].trim()
      ? entry["display_name"].trim()
      : isRecord(entry) && typeof entry["name"] === "string" && entry["name"].trim()
        ? (entry["name"] as string).trim()
        : id;
    out.push({ id, name });
  }
  return out;
}

export async function fetchCustomProviderModels(input: {
  baseURL: string;
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<Array<{ id: string; name: string }>> {
  const normalized = normalizeCustomBaseURL(input.baseURL);
  if (!normalized) throw new Error("invalid-url");
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = (input.apiKey ?? "").trim();
  if (key) headers["Authorization"] = `Bearer ${key}`;
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl(`${normalized}/models`, {
    headers,
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    const err = new Error(`http-${response.status}`) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  const payload: unknown = await response.json().catch(() => null);
  return normalizeOpenAIModelList(payload);
}

export type CustomProviderConfigProps = {
  busy: boolean;
  status: string | null;
  error: string | null;
  onInstall: (input: LocalProviderInstallInput) => void | Promise<void>;
  onSaveApiKey: (providerId: string, apiKey: string) => void | Promise<void>;
  /** Persist the key in the server env store (transcription proxy reads it there). */
  onSaveEnvKey?: (envName: string, apiKey: string) => void | Promise<void>;
  /** Load an existing provider into this form instead of creating a new one. */
  editingProvider?: CustomProviderDraft | null;
  onCancelEdit?: () => void;
};

export function CustomProviderConfig(props: CustomProviderConfigProps) {
  const editing = props.editingProvider ?? null;
  const initialModelIds = editing?.modelIds ?? [];
  const [name, setName] = useState(editing?.name ?? "");
  const [providerId, setProviderId] = useState(editing?.id ?? "");
  const [providerIdTouched, setProviderIdTouched] = useState(Boolean(editing));
  const [baseUrl, setBaseUrl] = useState(editing?.baseURL ?? "");
  const [apiKey, setApiKey] = useState("");
  const [apiFlavor, setApiFlavor] = useState<"chat" | "whisper">(editing?.apiFlavor ?? "chat");
  const [modelIdsText, setModelIdsText] = useState(initialModelIds.join("\n"));
  const [detected, setDetected] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>(initialModelIds);
  const [setDefault, setSetDefault] = useState(!editing);
  const [probeState, setProbeState] = useState<"idle" | "checking" | "connected" | "unreachable" | "invalid">("idle");
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probeBusy, setProbeBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) return;
    // The provider list is above the fold; bring the editing form into view.
    document.getElementById("custom-provider-config")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editing?.id]);

  useEffect(() => {
    if (!providerIdTouched) {
      setProviderId(slugifyCustomProviderId(name));
    }
  }, [name, providerIdTouched]);

  const normalizedBaseUrl = useMemo(() => normalizeCustomBaseURL(baseUrl), [baseUrl]);
  const manualIds = useMemo(() => parseCustomModelIds(modelIdsText), [modelIdsText]);
  const isWhisper = apiFlavor === "whisper";
  // Transcription models cannot drive agent sessions, so they must never
  // become the workspace default (that is the exact 404 from the STT gateway).
  const effectiveSetDefault = isWhisper ? false : setDefault;

  useEffect(() => {
    setSelectedModels((current) => {
      const available = new Set([...detected.map((m) => m.id), ...manualIds]);
      const kept = current.filter((id) => available.has(id));
      if (kept.length > 0 || current.length > 0) return kept;
      const first = detected[0]?.id ?? manualIds[0];
      return first ? [first] : [];
    });
  }, [detected, manualIds]);

  const toggleModel = (modelId: string) => {
    setSelectedModels((current) =>
      current.includes(modelId) ? current.filter((id) => id !== modelId) : [...current, modelId],
    );
  };

  const applyDetected = (models: Array<{ id: string; name: string }>) => {
    setDetected(models);
    setProbeState("connected");
    if (models.length > 0) {
      setModelIdsText((current) => {
        const existing = new Set(parseCustomModelIds(current));
        const merged = [...existing];
        for (const m of models) {
          if (!existing.has(m.id)) merged.push(m.id);
        }
        return merged.join("\n");
      });
    }
  };

  const handleDetect = async () => {
    setProbeBusy(true);
    setProbeError(null);
    setProbeState("checking");
    try {
      applyDetected(await fetchCustomProviderModels({ baseURL: baseUrl, apiKey }));
    } catch {
      // Gateways vary: some serve /models straight from the base URL,
      // others only under a /v1 suffix. Retry once with the other shape
      // before reporting the server as unreachable.
      const fallbackBase = normalizedBaseUrl && !/\/v1$/i.test(normalizedBaseUrl)
        ? `${normalizedBaseUrl}/v1`
        : null;
      if (fallbackBase) {
        try {
          applyDetected(await fetchCustomProviderModels({ baseURL: fallbackBase, apiKey }));
          setBaseUrl(fallbackBase);
          return;
        } catch {
          // Fall through to the unreachable state below.
        }
      }
      setDetected([]);
      setProbeState(normalizedBaseUrl ? "unreachable" : "invalid");
      setProbeError(t("custom_provider.detect_failed"));
    } finally {
      setProbeBusy(false);
    }
  };

  const handleInstall = async () => {
    setKeyError(null);
    const finalProviderId = editing
      ? editing.id
      : (providerIdTouched ? providerId : slugifyCustomProviderId(name)).trim();
    const finalName = name.trim() || finalProviderId;
    if (!finalProviderId || !normalizedBaseUrl || selectedModels.length === 0) return;
    const main = selectedModels[0];
    if (!main) return;
    const extras = selectedModels.slice(1);
    const supportsAudio = apiFlavor === "whisper";
    const key = apiKey.trim();
    // Whisper keys go to the server env store too: the transcription proxy
    // reads the credential from there (the engine vault is engine-only).
    // Keyless servers (no key typed) declare no env at all, so the proxy
    // calls them without an Authorization header.
    const credentialEnvName = supportsAudio && key ? credentialEnvNameForProvider(finalProviderId) : undefined;
    await props.onInstall({
      providerId: finalProviderId,
      name: finalName,
      baseURL: normalizedBaseUrl,
      modelId: main,
      modelName: main,
      setDefault: effectiveSetDefault,
      supportsVision: false,
      supportsAudio,
      ...(credentialEnvName ? { credentialEnvName } : {}),
      ...(editing ? { replaceModels: true } : {}),
      extraModels: extras.map((modelId) => ({ modelId, modelName: modelId, supportsVision: false, supportsAudio })),
    });
    if (supportsAudio) {
      registerSttProviderId(finalProviderId);
    }
    if (key) {
      try {
        await props.onSaveApiKey(finalProviderId, key);
      } catch (error) {
        setKeyError(error instanceof Error ? error.message : t("custom_provider.key_save_failed"));
      }
      if (credentialEnvName && props.onSaveEnvKey) {
        try {
          await props.onSaveEnvKey(credentialEnvName, key);
        } catch (error) {
          setKeyError(error instanceof Error ? error.message : t("custom_provider.key_save_failed"));
        }
      }
    }
  };

  const canInstall =
    !props.busy &&
    (providerIdTouched ? providerId.trim() : slugifyCustomProviderId(name)).length > 0 &&
    normalizedBaseUrl !== null &&
    selectedModels.length > 0;

  return (
    <Card id="custom-provider-config" variant="outline" size="sm">
      <CardHeader>
        <CardTitle>
          {editing ? t("custom_provider.edit_title", { name: editing.name }) : t("custom_provider.title")}
        </CardTitle>
        <CardDescription>
          {editing ? t("custom_provider.edit_desc") : t("custom_provider.desc")}
        </CardDescription>
        <CardAction>
          <Button variant="ghost" size="icon-sm" onClick={() => void handleDetect()} disabled={probeBusy || !baseUrl.trim()}>
            <RefreshCw className={probeBusy ? "animate-spin" : ""} />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {props.error ? (
          <Alert variant="destructive">
            <XCircle />
            <AlertDescription>{props.error}</AlertDescription>
          </Alert>
        ) : null}

        <FieldSet className="gap-3">
          <FieldLegend variant="label">{t("custom_provider.server_section")}</FieldLegend>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="custom-provider-name">{t("custom_provider.name_label")}</FieldLabel>
              <Input
                id="custom-provider-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                placeholder={t("custom_provider.name_placeholder")}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="custom-provider-id">{t("custom_provider.id_label")}</FieldLabel>
              <Input
                id="custom-provider-id"
                type="text"
                value={editing ? editing.id : providerIdTouched ? providerId : slugifyCustomProviderId(name)}
                onChange={(event) => {
                  setProviderIdTouched(true);
                  setProviderId(slugifyCustomProviderId(event.currentTarget.value));
                }}
                placeholder="vllm-institucional"
                autoComplete="off"
                spellCheck={false}
                disabled={Boolean(editing)}
              />
              <FieldDescription>
                {editing ? t("custom_provider.id_readonly") : t("custom_provider.id_desc")}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="custom-provider-url">{t("custom_provider.url_label")}</FieldLabel>
              <Input
                id="custom-provider-url"
                type="text"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.currentTarget.value)}
                placeholder={CUSTOM_PROVIDER_EXAMPLE_URL}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
              />
              <FieldDescription>
                {t("custom_provider.url_desc", { url: CUSTOM_PROVIDER_EXAMPLE_URL })}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="custom-provider-key">{t("custom_provider.key_label")}</FieldLabel>
              <Input
                id="custom-provider-key"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.currentTarget.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <FieldDescription>
                {editing ? t("custom_provider.key_keep_hint") : t("custom_provider.key_desc")}
              </FieldDescription>
            </Field>
          </FieldGroup>
        </FieldSet>

        <FieldSet className="gap-3">
          <FieldLegend variant="label">{t("custom_provider.api_section")}</FieldLegend>
          <FieldDescription>{t("custom_provider.api_desc")}</FieldDescription>
          <RadioGroup
            className="w-full gap-2"
            value={apiFlavor}
            onValueChange={(value) => {
              if (value === "whisper" || value === "chat") setApiFlavor(value);
            }}
          >
            <FieldLabel htmlFor="custom-provider-api-chat">
              <Field orientation="horizontal" size="sm">
                <RadioGroupItem value="chat" id="custom-provider-api-chat" />
                <FieldContent className="flex-row justify-between w-full">
                  <FieldTitle>{t("custom_provider.api_chat_label")}</FieldTitle>
                  <FieldDescription>{t("custom_provider.api_chat_desc")}</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
            <FieldLabel htmlFor="custom-provider-api-whisper">
              <Field orientation="horizontal" size="sm">
                <RadioGroupItem value="whisper" id="custom-provider-api-whisper" />
                <FieldContent className="flex-row justify-between w-full">
                  <FieldTitle>{t("custom_provider.api_whisper_label")}</FieldTitle>
                  <FieldDescription>{t("custom_provider.api_whisper_desc")}</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
          </RadioGroup>
        </FieldSet>

        <Alert>
          {probeState === "checking" || probeBusy ? (
            <Loader2 className="animate-spin" />
          ) : probeState === "connected" ? (
            <CheckCircle2 className="text-green-11!" />
          ) : probeState === "idle" ? (
            <Server />
          ) : (
            <XCircle />
          )}
          <AlertDescription>
            {probeState === "checking" || probeBusy
              ? t("custom_provider.checking")
              : probeState === "connected"
                ? t("custom_provider.connected", { count: detected.length })
                : probeState === "invalid"
                  ? t("custom_provider.prompt_url")
                    : probeState === "unreachable"
                      ? (probeError ?? t("custom_provider.unreachable"))
                      : t("custom_provider.detect_hint", {
                          baseURL: normalizedBaseUrl ?? (baseUrl.trim() || CUSTOM_PROVIDER_EXAMPLE_URL),
                        })}
          </AlertDescription>
        </Alert>

        <FieldSet className="gap-3">
          <FieldLegend variant="label">{t("custom_provider.models_section")}</FieldLegend>
          <FieldDescription>{t("custom_provider.models_desc")}</FieldDescription>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="custom-provider-models">{t("custom_provider.models_label")}</FieldLabel>
              <Textarea
                id="custom-provider-models"
                value={modelIdsText}
                onChange={(event) => setModelIdsText(event.currentTarget.value)}
                placeholder="qwen3-38b&#10;llama-3-70b"
                rows={3}
                spellCheck={false}
              />
              <FieldDescription>{t("custom_provider.models_hint")}</FieldDescription>
            </Field>
          </FieldGroup>
          <Button variant="outline" size="sm" className="self-start" onClick={() => void handleDetect()} disabled={probeBusy || !baseUrl.trim()}>
            {probeBusy && <Loader2 className="size-4 animate-spin" />}
            {t("custom_provider.detect_action")}
          </Button>
          {manualIds.length > 0 || detected.length > 0 ? (
            <div className="flex w-full flex-col gap-2">
              {[...new Set([...detected.map((m) => m.id), ...manualIds])].map((id) => (
                <FieldLabel key={id} htmlFor={`custom-provider-model-${id}`}>
                  <Field orientation="horizontal" size="sm">
                    <Checkbox
                      id={`custom-provider-model-${id}`}
                      name={`custom-provider-model-${id}`}
                      checked={selectedModels.includes(id)}
                      onCheckedChange={() => toggleModel(id)}
                      nativeButton
                      render={<button type="button" />}
                    />
                    <FieldContent className="flex-row justify-between w-full">
                      <FieldTitle>{detected.find((m) => m.id === id)?.name ?? id}</FieldTitle>
                      <FieldDescription>{id}</FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              ))}
            </div>
          ) : null}
        </FieldSet>

        {keyError ? (
          <Alert variant="destructive">
            <XCircle />
            <AlertDescription>{keyError}</AlertDescription>
          </Alert>
        ) : null}

        {props.status ? (
          <Alert>
            <CheckCircle2 />
            <AlertDescription>{props.status}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
      <CardFooter className="border-t border-border">
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <Checkbox
              id="custom-provider-set-default"
              name="custom-provider-set-default"
              checked={effectiveSetDefault}
              onCheckedChange={setSetDefault}
              disabled={isWhisper}
              nativeButton
              render={<button type="button" />}
            />
            <FieldLabel htmlFor="custom-provider-set-default">{t("custom_provider.set_default")}</FieldLabel>
          </Field>
          {isWhisper ? (
            <FieldDescription>{t("custom_provider.whisper_no_default")}</FieldDescription>
          ) : null}
        </FieldGroup>
        <Button onClick={() => void handleInstall()} disabled={!canInstall}>
          {props.busy && <Loader2 className="size-4 animate-spin" />}
          {editing
            ? t("custom_provider.save_changes")
            : selectedModels.length > 1
              ? t("custom_provider.add_n_models", { count: selectedModels.length })
              : t("custom_provider.add_to_workspace")}
        </Button>
        {editing && props.onCancelEdit ? (
          <Button variant="ghost" onClick={props.onCancelEdit} disabled={props.busy}>
            {t("common.cancel")}
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}
