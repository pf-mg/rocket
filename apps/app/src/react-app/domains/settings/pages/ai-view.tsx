/** @jsxImportSource react */
import { Button } from "@/components/ui/button";
import { useState, type ReactNode } from "react";
import { ArrowRight, Folder, FolderOpen, Pencil, RefreshCw } from "lucide-react";

import { t } from "@/i18n";
import { isCloudManagedProviderKey } from "@/react-app/domains/connections/provider-auth/cloud-provider-config";
import { ProviderIcon } from "../../../design-system/provider-icon";
import { SettingsNotice, SettingsStatusBadge } from "../settings-section";
import {
  LayoutSection,
  LayoutSectionDescription,
  LayoutSectionHeader,
  LayoutSectionItem,
  LayoutSectionItemFootnote,
  LayoutSectionItemHeader,
  LayoutSectionItemHeaderActions,
  LayoutSectionItemTitle,
  LayoutSectionTitle,
  LayoutStack,
} from "../settings-layout";

export type ConnectedProviderModel = {
  id: string;
  name: string;
  status?: string;
  supportsVision?: boolean;
  supportsAudio?: boolean;
};

export type ConnectedProvider = {
  id: string;
  name: string;
  source?: "env" | "api" | "config" | "custom";
  /** OpenAI-compatible base URL, when the provider has one. */
  baseURL?: string;
  /** Models the engine currently serves for this provider. */
  models?: ConnectedProviderModel[];
};

export type AiSettingsViewProps = {
  busy: boolean;
  providerAuthBusy: boolean;
  providerStatusLabel: string;
  providerStatusStyle: string;
  providerSummary: string;
  connectedProviders: ConnectedProvider[];
  disconnectingProviderId: string | null;
  providerConnectError: string | null;
  providerDisconnectStatus: string | null;
  providerDisconnectError: string | null;
  onOpenProviderAuth: () => void | Promise<void>;
  onDisconnectProvider: (providerId: string) => void | Promise<void>;
  /** Re-reads the provider catalog from the engine so newly added/removed models appear. */
  onRefreshProviderModels: (providerId: string) => Promise<{ modelCount: number }>;
  canDisconnectProvider: (provider: ConnectedProvider) => boolean;
  canAddProviders: boolean;
  organizationName?: string;
  /** Set of local provider IDs that were imported from cloud. */
  cloudProviderIds?: Set<string>;
  /** Subtle fallback row when OpenWork Models is not connected and the banner was dismissed. */
  showOpenWorkModelsConnect?: boolean;
  /** Den entitlement is present but local engine has no selectable openwork models yet. */
  showOpenWorkModelsSyncing?: boolean;
  onSubscribeOpenWorkModels?: () => void | Promise<void>;
  cloudProvidersView?: ReactNode;
  /** Generic institutional server form (vLLM / OpenAI-compatible). */
  customProviderView?: ReactNode;
  /** Opens an existing OpenAI-compatible provider in the institutional form. */
  onEditProvider?: (provider: ConnectedProvider) => void;
};

function providerSourceLabel(source?: ConnectedProvider["source"]) {
  if (source === "env") return t("settings.provider_source_env");
  if (source === "api") return t("settings.provider_source_api");
  if (source === "config") return t("settings.provider_source_config");
  if (source === "custom") return t("settings.provider_source_config");
  return null;
}

function providerSourceBadgeClassName(input: { orgManaged: boolean; source?: ConnectedProvider["source"] }) {
  if (input.orgManaged) {
    return "shrink-0 rounded-full border border-blue-6 bg-blue-2 px-2 py-0.5 text-[10px] font-medium text-blue-11";
  }
  if (input.source === "env") {
    return "shrink-0 rounded-full border border-amber-6 bg-amber-2 px-2 py-0.5 text-[10px] font-medium text-amber-11";
  }
  return "shrink-0 rounded-full border border-dls-border bg-dls-sidebar/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground";
}

function providerStatusTone(label: string): "ready" | "warning" | "neutral" {
  if (label.toLowerCase().includes("connected")) return "ready";
  if (label.toLowerCase().includes("error") || label.toLowerCase().includes("fail")) return "warning";
  return "neutral";
}

export function AiSettingsView(props: AiSettingsViewProps) {
  const organizationProviderLabel = props.organizationName?.trim() || t("settings.provider_source_organization");
  const [expandedProviderIds, setExpandedProviderIds] = useState<Set<string>>(() => new Set());
  const [refreshingProviderId, setRefreshingProviderId] = useState<string | null>(null);
  const [refreshNotice, setRefreshNotice] = useState<{ tone: "neutral" | "error"; message: string } | null>(null);

  const toggleProviderModels = (providerId: string) => {
    setExpandedProviderIds((current) => {
      const next = new Set(current);
      if (next.has(providerId)) next.delete(providerId);
      else next.add(providerId);
      return next;
    });
  };

  const refreshProviderModels = async (provider: ConnectedProvider) => {
    if (refreshingProviderId !== null) return;
    setRefreshingProviderId(provider.id);
    setRefreshNotice(null);
    try {
      const { modelCount } = await props.onRefreshProviderModels(provider.id);
      setRefreshNotice({
        tone: "neutral",
        message: t("settings.models_refreshed", { name: provider.name, count: modelCount }),
      });
      // Reveal the freshly fetched catalog so the user sees the result.
      setExpandedProviderIds((current) => {
        const next = new Set(current);
        next.add(provider.id);
        return next;
      });
    } catch (error) {
      setRefreshNotice({
        tone: "error",
        message: error instanceof Error && error.message.trim()
          ? error.message
          : t("settings.refresh_models_failed"),
      });
    } finally {
      setRefreshingProviderId(null);
    }
  };

  return (
    <LayoutStack>
      {/* ---- Providers ---- */}
      <LayoutSection>
        <LayoutSectionHeader>
          <LayoutSectionTitle>{t("settings.providers_title")}</LayoutSectionTitle>
          <LayoutSectionDescription>{t("settings.providers_desc")}</LayoutSectionDescription>
        </LayoutSectionHeader>

        <LayoutSectionItem>
          <LayoutSectionItemHeader>
            <LayoutSectionItemTitle>
              {props.providerSummary}
              <SettingsStatusBadge
                tone={providerStatusTone(props.providerStatusLabel)}
                label={props.providerStatusLabel}
              />
            </LayoutSectionItemTitle>
            {props.canAddProviders ? (
              <LayoutSectionItemHeaderActions>
                <Button
                  data-tour="ai-connect-provider"
                  onClick={() => void props.onOpenProviderAuth()}
                  disabled={props.busy || props.providerAuthBusy}
                >
                  {props.providerAuthBusy
                    ? t("settings.loading_providers")
                    : t("settings.connect_provider")}
                </Button>
              </LayoutSectionItemHeaderActions>
            ) : null}
          </LayoutSectionItemHeader>
        </LayoutSectionItem>

        {props.connectedProviders.length > 0 ? (
          <div className="space-y-2">
            {props.connectedProviders.map((provider) => {
              const orgManaged = isCloudManagedProviderKey(provider.id);
              const managedByCloud = orgManaged || props.cloudProviderIds?.has(provider.id) === true;
              const sourceLabel = orgManaged
                ? organizationProviderLabel
                : providerSourceLabel(provider.source);
              const models = provider.models ?? [];
              const expanded = expandedProviderIds.has(provider.id);
              const refreshing = refreshingProviderId === provider.id;
              const modelsPanelId = `provider-models-${provider.id}`;
              const canEditProvider =
                props.onEditProvider !== undefined &&
                !managedByCloud &&
                (provider.source === "config" || provider.source === "custom") &&
                Boolean(provider.baseURL);
              const toggleLabel = expanded
                ? t("settings.hide_models", { name: provider.name })
                : t("settings.show_models", { name: provider.name });
              return (
                <LayoutSectionItem
                  key={provider.id}
                  className="gap-0 overflow-hidden rounded-2xl border border-dls-border"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggleProviderModels(provider.id)}
                        aria-expanded={expanded}
                        aria-controls={modelsPanelId}
                        aria-label={toggleLabel}
                        title={toggleLabel}
                        className="shrink-0 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-dls-hover hover:text-dls-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {expanded
                          ? <FolderOpen size={16} aria-hidden="true" />
                          : <Folder size={16} aria-hidden="true" />}
                      </button>
                      <ProviderIcon providerId={provider.id} size={20} className="text-dls-text" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-dls-text">{provider.name}</span>
                          {sourceLabel ? (
                            <span className={providerSourceBadgeClassName({ orgManaged, source: provider.source })}>
                              {sourceLabel}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="truncate font-mono">{provider.id}</span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">
                            {models.length > 0
                              ? t("settings.provider_models_count", { count: models.length })
                              : t("settings.provider_no_models")}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {canEditProvider ? (
                        <Button
                          variant="outline"
                          onClick={() => props.onEditProvider?.(provider)}
                          disabled={props.busy || props.providerAuthBusy}
                        >
                          <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                          {t("settings.edit_provider")}
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        onClick={() => void refreshProviderModels(provider)}
                        disabled={props.busy || props.providerAuthBusy || refreshingProviderId !== null}
                      >
                        <RefreshCw
                          className={`mr-1.5 size-3.5 ${refreshing ? "animate-spin" : ""}`}
                          aria-hidden="true"
                        />
                        {refreshing ? t("settings.refreshing_models") : t("settings.refresh_models")}
                      </Button>
                      {!managedByCloud ? (
                        <Button
                          variant="destructive"
                          onClick={() => void props.onDisconnectProvider(provider.id)}
                          disabled={
                            props.busy ||
                            props.providerAuthBusy ||
                            props.disconnectingProviderId !== null ||
                            !props.canDisconnectProvider(provider)
                          }
                        >
                          {props.disconnectingProviderId === provider.id
                            ? t("settings.disconnecting")
                            : props.canDisconnectProvider(provider)
                              ? t("settings.disconnect")
                              : t("settings.managed_by_env")}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {expanded ? (
                    <div
                      id={modelsPanelId}
                      className="border-t border-dls-border bg-dls-sidebar/20 px-4 py-3"
                    >
                      {models.length > 0 ? (
                        <ul
                          className="max-h-80 space-y-0.5 overflow-y-auto border-l border-dls-border pl-3"
                          aria-label={t("settings.provider_models_tree", { name: provider.name })}
                        >
                          {models.map((model) => (
                            <li
                              key={model.id}
                              className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-dls-hover"
                            >
                              <span className="min-w-0 flex-1 truncate text-dls-text">{model.name}</span>
                              <span className="hidden shrink-0 font-mono text-[10px] text-muted-foreground sm:inline">
                                {model.id}
                              </span>
                              {model.status && model.status !== "active" ? (
                                <span className="shrink-0 rounded-full border border-dls-border bg-dls-sidebar/40 px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                                  {model.status}
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-muted-foreground">{t("settings.provider_no_models")}</p>
                      )}
                    </div>
                  ) : null}
                </LayoutSectionItem>
              );
            })}
          </div>
        ) : null}

        {props.showOpenWorkModelsConnect ? (
          <LayoutSectionItem className="flex-row flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-dls-border px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <ProviderIcon providerId="openwork" size={20} className="text-muted-foreground" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-dls-text">Rocket Models</span>
                  <span className="shrink-0 rounded-full border border-dls-border bg-dls-sidebar/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {t("settings.rocket_models_not_connected")}
                  </span>
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {t("settings.rocket_models_desc")}
                </div>
              </div>
            </div>
            <Button
              variant="outline"
              onClick={() => void props.onSubscribeOpenWorkModels?.()}
              disabled={props.busy || props.providerAuthBusy}
            >
              {t("settings.rocket_models_connect")}
              <ArrowRight className="ml-1.5 size-3.5" />
            </Button>
          </LayoutSectionItem>
        ) : null}

        {props.showOpenWorkModelsSyncing ? (
          <LayoutSectionItem className="flex-row flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-6/50 bg-amber-2/20 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <ProviderIcon providerId="openwork" size={20} className="text-amber-11" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-dls-text">Rocket Models</span>
                  <span className="shrink-0 rounded-full border border-amber-6 bg-amber-3 px-2 py-0.5 text-[10px] font-medium text-amber-11">
                    {t("settings.rocket_models_syncing")}
                  </span>
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {t("settings.rocket_models_syncing_desc")}
                </div>
              </div>
            </div>
          </LayoutSectionItem>
        ) : null}

        {refreshNotice ? (
          <SettingsNotice tone={refreshNotice.tone === "error" ? "error" : "neutral"}>
            {refreshNotice.message}
          </SettingsNotice>
        ) : null}
        {props.providerConnectError ? (
          <SettingsNotice tone="error">{props.providerConnectError}</SettingsNotice>
        ) : null}
        {props.providerDisconnectStatus ? (
          <SettingsNotice>{props.providerDisconnectStatus}</SettingsNotice>
        ) : null}
        {props.providerDisconnectError ? (
          <SettingsNotice tone="error">{props.providerDisconnectError}</SettingsNotice>
        ) : null}

        <LayoutSectionItemFootnote>{t("settings.api_keys_info")}</LayoutSectionItemFootnote>
      </LayoutSection>

      {props.customProviderView}

      {props.cloudProvidersView}

    </LayoutStack>
  );
}
