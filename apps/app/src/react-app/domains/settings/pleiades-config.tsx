/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { t } from "@/i18n";
import { normalizeExternalProviderPolicy } from "@/app/lib/inference-policy";
import {
  useExternalProvidersAllowed,
  useInferencePolicyStore,
} from "./inference-policy-store";
import {
  PLEIADES_AUTO_MODEL_ID,
  PLEIADES_MODELS_PATH,
  PLEIADES_PROVIDER_ID,
  PLEIADES_PROVIDER_NAME,
  PLEIADES_QUOTA_PATH,
  checkPleiadesServer,
  getPleiadesStatus,
  normalizePleiadesModels,
  normalizePleiadesQuota,
  pleiadesInferenceBaseURL,
  pleiadesRequestJson,
  pleiadesRetryAfterSeconds,
  resolvePleiadesBaseUrls,
  type PleiadesModelSummary,
  type PleiadesQuotaWindow,
  type PleiadesStatus as PleiadesErrorStatus,
} from "../../../app/lib/pleiades";
import { PleiadesExtraRoot } from "./pleiades-extra-root";
import { PleiadesWorkerSection } from "./pleiades-worker-section";
import type { LocalProviderInstallInput } from "./openai-image-extension";
import { registerExtensionConfig, type ExtensionConfigContext } from "./extension-registry";

const pleiadesConfigFactory = (ctx: ExtensionConfigContext) => (
  <PleiadesConfig
    busy={ctx.localProvider.busy}
    status={ctx.localProvider.status}
    error={ctx.localProvider.error}
    onInstall={ctx.localProvider.onInstall}
    onSaveApiKey={ctx.localProvider.onSaveApiKey}
  />
);

registerExtensionConfig("openwork.pleiades.settings", pleiadesConfigFactory);
registerExtensionConfig("pleiades", pleiadesConfigFactory);

/** Example URL shown as placeholder; the operator points at their own installation. */
export const PLEIADES_EXAMPLE_URL = "https://pleiades.instituicao";

type PleiadesProbe =
  | { status: "invalid" | "no-key" | "not-pleiades"; apiBaseUrl: null; models: [] }
  | { status: "connected"; apiBaseUrl: string; models: PleiadesModelSummary[] };

type PleiadesStatus = "checking" | PleiadesProbe["status"] | PleiadesErrorStatus;

const KEY_DEBOUNCE_MS = 500;

function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** Mensagem do estado mapeado; `unreachable` é só rede/timeout (Req 12.2). */
function pleiadesStatusMessage(status: PleiadesStatus, retryAfterSeconds: number | null): string | null {
  switch (status) {
    case "unauthorized":
      return t("pleiades.status_unauthorized");
    case "pending":
      return t("pleiades.status_pending");
    case "forbidden":
      return t("pleiades.status_forbidden");
    case "quota":
      return retryAfterSeconds === null
        ? t("pleiades.status_quota")
        : t("pleiades.status_quota_retry", { seconds: retryAfterSeconds });
    case "busy":
      return t("pleiades.status_busy");
    case "identity-unavailable":
      return t("pleiades.status_identity_unavailable");
    default:
      return null;
  }
}

function usePleiadesModels(baseUrl: string, appKey: string) {
  const trimmedBaseUrl = baseUrl.trim();
  const trimmedKey = appKey.trim();
  const { data, error, isFetching, refetch } = useQuery({
    // A chave faz parte da chave de cache: trocar a chave refaz a sonda, e um
    // resultado aceito para uma chave nunca vale para outra (Req 11.4).
    queryKey: ["pleiades", "models", trimmedBaseUrl, trimmedKey],
    queryFn: async (): Promise<PleiadesProbe> => {
      const baseUrls = resolvePleiadesBaseUrls({ baseUrl: trimmedBaseUrl });
      if (!baseUrls) return { status: "invalid", apiBaseUrl: null, models: [] };
      if (!trimmedKey) return { status: "no-key", apiBaseUrl: null, models: [] };
      // Erros de resposta do Pleiades (DenApiError) sobem para `getPleiadesStatus`.
      const appVersion = await checkPleiadesServer(baseUrls, { token: trimmedKey });
      if (!appVersion) return { status: "not-pleiades", apiBaseUrl: null, models: [] };
      const payload = await pleiadesRequestJson<unknown>(baseUrls, PLEIADES_MODELS_PATH, { token: trimmedKey });
      return {
        status: "connected",
        apiBaseUrl: baseUrls.apiBaseUrl,
        models: normalizePleiadesModels(payload),
      };
    },
    retry: false,
    refetchOnWindowFocus: false,
  });

  const status: PleiadesStatus = isFetching
    ? "checking"
    : error
      ? getPleiadesStatus(error)
      : (data?.status ?? "invalid");
  const retryAfterSeconds = error ? pleiadesRetryAfterSeconds(error) : null;

  return { data: error ? undefined : data, isFetching, refetch, status, retryAfterSeconds };
}

function usePleiadesQuota(apiBaseUrl: string | null, appKey: string) {
  const key = appKey.trim();
  const { data } = useQuery({
    queryKey: ["pleiades", "quota", apiBaseUrl, key],
    enabled: apiBaseUrl !== null && key.length > 0,
    queryFn: async (): Promise<PleiadesQuotaWindow[]> => {
      const payload = await pleiadesRequestJson<unknown>({ baseUrl: apiBaseUrl!, apiBaseUrl: apiBaseUrl! }, PLEIADES_QUOTA_PATH, {
        token: key,
      });
      return normalizePleiadesQuota(payload);
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
  // Falha ou resposta vazia: o bloco some e o resto da tela segue usável (Req 12.6).
  return data ?? [];
}

export type PleiadesConfigProps = {
  busy: boolean;
  status: string | null;
  error: string | null;
  onInstall: (input: LocalProviderInstallInput) => void | Promise<void>;
  /** Grava a chave como credencial do provedor (mesmo armazém do provedor customizado). */
  onSaveApiKey: (providerId: string, apiKey: string) => void | Promise<void>;
};

export function PleiadesConfig(props: PleiadesConfigProps) {
  const [baseUrl, setBaseUrl] = useState("");
  const [appKey, setAppKey] = useState("");
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [setDefault, setSetDefault] = useState(true);
  const externalProviderPolicy = useInferencePolicyStore((state) => state.externalProviderPolicy);
  const setExternalProviderPolicy = useInferencePolicyStore((state) => state.setExternalProviderPolicy);
  const externalProvidersAllowed = useExternalProvidersAllowed();

  const [keyError, setKeyError] = useState<string | null>(null);
  const debouncedBaseUrl = useDebouncedValue(baseUrl, KEY_DEBOUNCE_MS);
  const debouncedKey = useDebouncedValue(appKey, KEY_DEBOUNCE_MS);
  // A sonda só vale quando corresponde ao que está digitado agora.
  const probeSettled =
    debouncedBaseUrl.trim() === baseUrl.trim() && debouncedKey.trim() === appKey.trim();

  const { data, isFetching, refetch, status, retryAfterSeconds } = usePleiadesModels(
    debouncedBaseUrl,
    debouncedKey,
  );
  const models = data?.status === "connected" ? data.models : [];
  const quotaWindows = usePleiadesQuota(
    data?.status === "connected" ? data.apiBaseUrl : null,
    debouncedKey,
  );
  const statusMessage = pleiadesStatusMessage(status, retryAfterSeconds);
  const canAdd = probeSettled && status === "connected" && appKey.trim().length > 0;

  const toggleModel = (modelId: string) => {
    setSelectedModels((current) =>
      current.includes(modelId) ? current.filter((id) => id !== modelId) : [...current, modelId],
    );
  };

  useEffect(() => {
    if (selectedModels.length === 0 && models.length > 0) {
      const first = models.find((model) => model.id === PLEIADES_AUTO_MODEL_ID) ?? models[0];
      if (first) setSelectedModels([first.id]);
    }
  }, [models, selectedModels.length]);

  useEffect(() => {
    setSelectedModels([]);
  }, [baseUrl, appKey]);

  const handleInstall = async () => {
    const key = appKey.trim();
    if (!canAdd || selectedModels.length === 0 || data?.status !== "connected" || !data.apiBaseUrl || !key) {
      return;
    }
    const chosen = selectedModels
      .map((id) => models.find((model) => model.id === id))
      .filter((model) => model !== undefined);
    // `auto` é o padrão do workspace sempre que estiver entre os escolhidos (Req 12.3).
    const main = chosen.find((model) => model.id === PLEIADES_AUTO_MODEL_ID) ?? chosen[0];
    if (!main) return;
    const extras = chosen.filter((model) => model.id !== main.id);
    // Credencial primeiro: se não puder ser gravada, o bloco do provedor não é
    // escrito e a chave digitada continua no campo (Req 11.1–11.3).
    setKeyError(null);
    try {
      await props.onSaveApiKey(PLEIADES_PROVIDER_ID, key);
    } catch {
      setKeyError(t("pleiades.key_save_failed"));
      return;
    }
    await props.onInstall({
      providerId: PLEIADES_PROVIDER_ID,
      name: PLEIADES_PROVIDER_NAME,
      baseURL: pleiadesInferenceBaseURL(data.apiBaseUrl),
      modelId: main.id,
      modelName: main.name,
      setDefault,
      supportsVision: false,
      extraModels: extras.map((model) => ({
        modelId: model.id,
        modelName: model.name,
        supportsVision: false,
      })),
    });
  };

  return (
    <Card variant="outline" size="sm">
      <CardHeader>
        <CardTitle>{t("pleiades.configuration")}</CardTitle>
        <CardDescription>{t("pleiades.configuration_desc")}</CardDescription>
        <CardAction>
          <Button variant="ghost" size="icon-sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={isFetching ? "animate-spin" : ""} />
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
          <FieldLegend variant="label">{t("pleiades.server_section")}</FieldLegend>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="pleiades-base-url">{t("pleiades.server_url_label")}</FieldLabel>
              <Input
                id="pleiades-base-url"
                type="text"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.currentTarget.value)}
                placeholder={PLEIADES_EXAMPLE_URL}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
              />
              <FieldDescription>
                {t("pleiades.server_url_desc", { url: PLEIADES_EXAMPLE_URL })}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="pleiades-app-key">{t("pleiades.key_label")}</FieldLabel>
              <Input
                id="pleiades-app-key"
                type="password"
                value={appKey}
                onChange={(event) => setAppKey(event.currentTarget.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <FieldDescription>
                {t("pleiades.key_desc")}
              </FieldDescription>
              {keyError ? (
                <FieldDescription role="alert" className="text-destructive">
                  {keyError}
                </FieldDescription>
              ) : null}
            </Field>
            <PleiadesExtraRoot serverUrl={baseUrl} />
            <PleiadesWorkerSection serverUrl={baseUrl} />
          </FieldGroup>
        </FieldSet>

        <FieldSet className="gap-3">
          <FieldLegend variant="label">{t("pleiades.inference_policy_section")}</FieldLegend>
          <FieldDescription>{t("pleiades.inference_policy_desc")}</FieldDescription>
          <Field>
            <FieldLabel htmlFor="pleiades-external-policy">
              {t("pleiades.external_policy_label")}
            </FieldLabel>
            <Select
              value={externalProviderPolicy}
              items={[
                { value: "follow", label: t("pleiades.external_policy_follow") },
                { value: "allow", label: t("pleiades.external_policy_allow") },
                { value: "block", label: t("pleiades.external_policy_block") },
              ]}
              onValueChange={(value) => {
                if (value) {
                  setExternalProviderPolicy(normalizeExternalProviderPolicy(value));
                }
              }}
            >
              <SelectTrigger
                id="pleiades-external-policy"
                className="w-full"
                aria-label={t("pleiades.external_policy_label")}
              >
                <SelectValue placeholder={t("pleiades.external_policy_follow")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="follow">{t("pleiades.external_policy_follow")}</SelectItem>
                <SelectItem value="allow">{t("pleiades.external_policy_allow")}</SelectItem>
                <SelectItem value="block">{t("pleiades.external_policy_block")}</SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>
              {externalProviderPolicy === "allow"
                ? t("pleiades.external_policy_allow_desc")
                : externalProviderPolicy === "block"
                  ? t("pleiades.external_policy_block_desc")
                  : t("pleiades.external_policy_follow_desc")}
            </FieldDescription>
          </Field>
          <Alert>
            {externalProvidersAllowed ? (
              <CheckCircle2 className="text-green-11!" />
            ) : (
              <XCircle />
            )}
            <AlertDescription>
              {externalProvidersAllowed
                ? t("pleiades.external_policy_effective_allowed")
                : t("pleiades.external_policy_effective_blocked")}
              {externalProviderPolicy === "follow"
                ? ` · ${t("pleiades.external_policy_pleiades_unavailable")}`
                : ""}
            </AlertDescription>
          </Alert>
          <FieldDescription>{t("pleiades.external_policy_note")}</FieldDescription>
        </FieldSet>

        <Alert>
          {status === "checking" ? (
            <Loader2 className="animate-spin" />
          ) : status === "connected" ? (
            <CheckCircle2 className="text-green-11!" />
          ) : (
            <XCircle />
          )}
          <AlertDescription>
            {status === "checking"
              ? t("pleiades.checking")
              : status === "connected"
                ? t("pleiades.connected", { count: models.length })
                : status === "not-pleiades"
                  ? t("pleiades.not_pleiades")
                  : status === "invalid"
                    ? t("pleiades.prompt_url")
                    : status === "no-key"
                      ? t("pleiades.prompt_key")
                      : (statusMessage ?? t("pleiades.unreachable"))}
          </AlertDescription>
        </Alert>

        {status === "not-pleiades" ? (
          <Alert>
            <AlertDescription>
              {t("pleiades.not_pleiades_hint")}
            </AlertDescription>
          </Alert>
        ) : null}

        {status === "unreachable" ? (
          <Empty className="flex-none p-6" variant="ghost">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Server />
              </EmptyMedia>
              <EmptyTitle>{t("pleiades.unreachable_title")}</EmptyTitle>
              <EmptyDescription>
                {t("pleiades.unreachable_desc")}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => void refetch()} disabled={isFetching}>
                <RefreshCw className={isFetching ? "animate-spin" : ""} />
                {t("pleiades.retry")}
              </Button>
            </EmptyContent>
          </Empty>
        ) : null}

        {status === "connected" && quotaWindows.length > 0 ? (
          <PleiadesQuotaBar windows={quotaWindows} />
        ) : null}

        {status === "connected" && models.length > 0 ? (
          <div className="flex flex-col gap-2">
            <FieldSet className="gap-3">
              <FieldLegend variant="label">{t("pleiades.models_section")}</FieldLegend>
              <FieldDescription>
                {t("pleiades.models_desc")}
              </FieldDescription>
              <div className="flex w-full flex-col gap-2">
                {models.map((model) => (
                  <PleiadesModelCheckRow
                    key={model.id}
                    model={model}
                    checked={selectedModels.includes(model.id)}
                    onCheckedChange={() => toggleModel(model.id)}
                  />
                ))}
              </div>
            </FieldSet>
          </div>
        ) : null}

        {status === "connected" && models.length === 0 ? (
          <Empty className="flex-none p-6" variant="ghost">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Server />
              </EmptyMedia>
              <EmptyTitle>{t("pleiades.no_models_title")}</EmptyTitle>
              <EmptyDescription>
                {t("pleiades.no_models_desc")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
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
              id="pleiades-set-default"
              name="pleiades-set-default"
              checked={setDefault}
              onCheckedChange={setSetDefault}
              nativeButton
              render={<button type="button" />}
            />
            <FieldLabel htmlFor="pleiades-set-default">{t("pleiades.set_default")}</FieldLabel>
          </Field>
        </FieldGroup>
        <Button
          onClick={() => void handleInstall()}
          disabled={props.busy || selectedModels.length === 0 || !canAdd}
        >
          {props.busy && <Loader2 className="size-4 animate-spin" />}
          {selectedModels.length > 1
            ? t("pleiades.add_n_models", { count: selectedModels.length })
            : t("pleiades.add_to_workspace")}
        </Button>
      </CardFooter>
    </Card>
  );
}

function PleiadesModelCheckRow({ model, checked, onCheckedChange }: {
  model: PleiadesModelSummary;
  checked: boolean;
  onCheckedChange: () => void;
}) {
  return (
    <FieldLabel htmlFor={`pleiades-model-${model.id}`}>
      <Field orientation="horizontal" size="sm">
        <Checkbox
          id={`pleiades-model-${model.id}`}
          name={`pleiades-model-${model.id}`}
          checked={checked}
          onCheckedChange={onCheckedChange}
          nativeButton
          render={<button type="button" />}
        />
        <FieldContent className="flex-row justify-between w-full">
          <FieldTitle>{model.name}</FieldTitle>
          <FieldDescription>
            {model.multiplier !== undefined
              ? `${model.id} · ${t("pleiades.multiplier", { value: model.multiplier })}`
              : model.id}
          </FieldDescription>
        </FieldContent>
      </Field>
    </FieldLabel>
  );
}

function formatTokens(value: number): string {
  return Math.round(value).toLocaleString();
}

function quotaWindowLabel(id: string): string {
  if (id === "5h") return t("pleiades.quota_window_5h");
  if (id === "week") return t("pleiades.quota_window_week");
  if (id === "month") return t("pleiades.quota_window_month");
  return id;
}

/** Uso por janela de cota: barra com texto. Não é renderizado quando a leitura falha. */
export function PleiadesQuotaBar({ windows }: { windows: PleiadesQuotaWindow[] }) {
  return (
    <FieldSet className="gap-3" data-testid="pleiades-quota">
      <FieldLegend variant="label">{t("pleiades.quota_section")}</FieldLegend>
      <div className="flex w-full flex-col gap-3">
        {windows.map((window) => {
          const percent =
            window.limit !== null && window.limit > 0
              ? Math.min(100, Math.round((window.used / window.limit) * 100))
              : 0;
          return (
            <div key={window.id} className="flex flex-col gap-1">
              <div className="flex justify-between text-sm">
                <span>{quotaWindowLabel(window.id)}</span>
                <span className="tabular-nums text-muted-foreground">
                  {window.limit === null
                    ? t("pleiades.quota_unlimited", { used: formatTokens(window.used) })
                    : t("pleiades.quota_used_of", {
                        used: formatTokens(window.used),
                        limit: formatTokens(window.limit),
                      })}
                </span>
              </div>
              {window.limit !== null ? (
                <div
                  role="progressbar"
                  aria-label={quotaWindowLabel(window.id)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  className="h-2 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className={window.exceeded ? "h-full bg-destructive" : "h-full bg-primary"}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              ) : null}
              {window.exceeded ? (
                <span className="text-xs text-destructive">
                  {window.retryAfterSeconds === null
                    ? t("pleiades.quota_exceeded")
                    : t("pleiades.quota_exceeded_retry", { seconds: window.retryAfterSeconds })}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </FieldSet>
  );
}
