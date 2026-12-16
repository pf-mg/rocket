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
  PLEIADES_MODELS_PATH,
  PLEIADES_PROVIDER_ID,
  PLEIADES_PROVIDER_NAME,
  checkPleiadesServer,
  normalizePleiadesModels,
  pleiadesInferenceBaseURL,
  pleiadesRequestJson,
  resolvePleiadesBaseUrls,
  type PleiadesModelSummary,
} from "../../../app/lib/pleiades";
import { PleiadesExtraRoot } from "./pleiades-extra-root";
import type { LocalProviderInstallInput } from "./openai-image-extension";
import { registerExtensionConfig, type ExtensionConfigContext } from "./extension-registry";

const pleiadesConfigFactory = (ctx: ExtensionConfigContext) => (
  <PleiadesConfig
    busy={ctx.localProvider.busy}
    status={ctx.localProvider.status}
    error={ctx.localProvider.error}
    onInstall={ctx.localProvider.onInstall}
  />
);

registerExtensionConfig("openwork.pleiades.settings", pleiadesConfigFactory);
registerExtensionConfig("pleiades", pleiadesConfigFactory);

/** Example URL shown as placeholder; the operator points at their own installation. */
export const PLEIADES_EXAMPLE_URL = "https://pleiades.instituicao";

type PleiadesProbe =
  | { status: "invalid"; apiBaseUrl: null; models: [] }
  | { status: "unreachable" | "not-pleiades"; apiBaseUrl: null; models: [] }
  | { status: "connected"; apiBaseUrl: string; models: PleiadesModelSummary[] };

type PleiadesStatus = "checking" | PleiadesProbe["status"];

function usePleiadesModels(baseUrl: string, appKey: string) {
  const trimmedBaseUrl = baseUrl.trim();
  const trimmedKey = appKey.trim();
  const { data, isFetching, refetch } = useQuery({
    queryKey: ["pleiades", "models", trimmedBaseUrl, trimmedKey ? "key" : "nokey"],
    queryFn: async (): Promise<PleiadesProbe> => {
      const baseUrls = resolvePleiadesBaseUrls({ baseUrl: trimmedBaseUrl });
      if (!baseUrls) return { status: "invalid", apiBaseUrl: null, models: [] };
      const key = trimmedKey ? trimmedKey : null;
      let appVersion: Awaited<ReturnType<typeof checkPleiadesServer>>;
      try {
        appVersion = await checkPleiadesServer(baseUrls, { token: key });
      } catch {
        return { status: "unreachable", apiBaseUrl: null, models: [] };
      }
      if (!appVersion) return { status: "not-pleiades", apiBaseUrl: null, models: [] };
      try {
        const payload = await pleiadesRequestJson<unknown>(baseUrls, PLEIADES_MODELS_PATH, { token: key });
        return {
          status: "connected",
          apiBaseUrl: baseUrls.apiBaseUrl,
          models: normalizePleiadesModels(payload),
        };
      } catch {
        return { status: "unreachable", apiBaseUrl: null, models: [] };
      }
    },
    refetchOnWindowFocus: false,
  });

  const status: PleiadesStatus = isFetching ? "checking" : (data?.status ?? "invalid");

  return { data, isFetching, refetch, status };
}

export type PleiadesConfigProps = {
  busy: boolean;
  status: string | null;
  error: string | null;
  onInstall: (input: LocalProviderInstallInput) => void | Promise<void>;
};

export function PleiadesConfig(props: PleiadesConfigProps) {
  const [baseUrl, setBaseUrl] = useState("");
  const [appKey, setAppKey] = useState("");
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [setDefault, setSetDefault] = useState(true);
  const externalProviderPolicy = useInferencePolicyStore((state) => state.externalProviderPolicy);
  const setExternalProviderPolicy = useInferencePolicyStore((state) => state.setExternalProviderPolicy);
  const externalProvidersAllowed = useExternalProvidersAllowed();

  const { data, isFetching, refetch, status } = usePleiadesModels(baseUrl, appKey);
  const models = data?.status === "connected" ? data.models : [];

  const toggleModel = (modelId: string) => {
    setSelectedModels((current) =>
      current.includes(modelId) ? current.filter((id) => id !== modelId) : [...current, modelId],
    );
  };

  useEffect(() => {
    if (selectedModels.length === 0 && models[0]) {
      setSelectedModels([models[0].id]);
    }
  }, [models, selectedModels.length]);

  useEffect(() => {
    setSelectedModels([]);
  }, [baseUrl, appKey]);

  const handleInstall = () => {
    if (selectedModels.length === 0 || data?.status !== "connected" || !data.apiBaseUrl) {
      return;
    }
    const chosen = selectedModels
      .map((id) => models.find((model) => model.id === id))
      .filter((model) => model !== undefined);
    const main = chosen[0];
    if (!main) return;
    const extras = chosen.slice(1);
    void props.onInstall({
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
            </Field>
            <PleiadesExtraRoot serverUrl={baseUrl} />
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
                    : t("pleiades.unreachable")}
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
          onClick={handleInstall}
          disabled={props.busy || selectedModels.length === 0 || status !== "connected"}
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
          <FieldDescription>{model.id}</FieldDescription>
        </FieldContent>
      </Field>
    </FieldLabel>
  );
}
