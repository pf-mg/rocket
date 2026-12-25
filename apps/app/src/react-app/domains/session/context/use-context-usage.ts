import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { compactSession } from "@/app/lib/opencode-session";
import type { OpenworkServerClient, OpenworkSessionSnapshot } from "@/app/lib/openwork-server";
import type { Client, ModelRef } from "@/app/types";
import { toast } from "@/components/ui/sonner";
import { currentLocale, t } from "@/i18n";
import {
  buildLocalProviderConfig,
  mergeLocalProviderBlock,
  OLLAMA_PROVIDER_CONFIG,
} from "@/react-app/domains/settings/openai-image-extension";
import { refreshProviderListQueries } from "@/react-app/infra/provider-list-query";
import { reloadEngineWithDesktopFallback } from "@/react-app/shell/engine-reload-escalation";
import type { ProviderCatalog } from "../surface/use-model-behavior";
import type { ContextUsageControls } from "./context-usage-indicator";
import { readCatalogContextLimit, readContextUsage, RECOMMENDED_CONTEXT_TOKENS, usageExceedsContext } from "./context-usage";
import { canCreateOllamaVariant, createOllamaVariant, fetchOllamaContext, measureOllamaContext } from "./ollama-context";

type UseContextUsageInput = {
  client: OpenworkServerClient;
  opencodeClient: Client;
  workspaceId: string;
  workspaceRoot: string;
  sessionId: string;
  snapshot: OpenworkSessionSnapshot | null;
  selectedModel: ModelRef;
  modelUnavailable: boolean;
  providerCatalog?: ProviderCatalog;
  isRemoteWorkspace: boolean;
  running: boolean;
  onModelChange: (model: ModelRef) => void;
  refetchSnapshot: () => Promise<{ data?: OpenworkSessionSnapshot }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function useContextUsage(input: UseContextUsageInput): ContextUsageControls {
  const {
    client, opencodeClient, workspaceId, workspaceRoot, sessionId, snapshot, selectedModel,
    modelUnavailable, providerCatalog, isRemoteWorkspace, running, onModelChange, refetchSnapshot,
  } = input;
  const queryClient = useQueryClient();
  const [compacting, setCompacting] = useState(false);
  const [creatingVariant, setCreatingVariant] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const catalogModel = providerCatalog?.[selectedModel.providerID]?.[selectedModel.modelID];
  // A remote workspace talks to the Ollama of its own machine, not this one.
  const local = selectedModel.providerID === OLLAMA_PROVIDER_CONFIG.providerId && !isRemoteWorkspace;
  const baseURL = catalogModel?.api?.url || OLLAMA_PROVIDER_CONFIG.baseURL;

  const ollamaQueryKey = useMemo(
    () => ["ollama", "context", baseURL, selectedModel.modelID],
    [baseURL, selectedModel.modelID],
  );
  const ollamaQuery = useQuery({
    queryKey: ollamaQueryKey,
    queryFn: () => fetchOllamaContext(selectedModel.modelID, baseURL),
    enabled: local && Boolean(selectedModel.modelID),
    staleTime: 10_000,
    // The size is changed in the Ollama app, so check when coming back from it.
    refetchOnWindowFocus: "always",
  });
  const refetchOllama = ollamaQuery.refetch;
  // The model is certainly loaded right after a response, which is when
  // Ollama can tell the context it opened with.
  useEffect(() => {
    if (local && !running) void refetchOllama();
  }, [local, refetchOllama, running, selectedModel.modelID]);

  const usage = useMemo(
    () => readContextUsage(snapshot?.messages ?? [], snapshot?.session.revert?.messageID),
    [snapshot],
  );
  const catalogLimit = useMemo(
    () => usageExceedsContext(snapshot?.messages ?? [], selectedModel, catalogModel?.limit?.context)
      ? null
      : readCatalogContextLimit(catalogModel),
    [catalogModel, selectedModel, snapshot],
  );
  const limitTokens = (local ? ollamaQuery.data?.limit : null) ?? catalogLimit;

  const onCompact = useCallback(async () => {
    setCompacting(true);
    try {
      await compactSession(opencodeClient, sessionId, selectedModel, { directory: workspaceRoot || undefined });
      // The engine answers the request even when the model failed to write the
      // summary, so the conversation itself is what tells the outcome.
      const { data } = await refetchSnapshot();
      if (!data || !readContextUsage(data.messages).compacted) throw new Error(t("context.compact_no_summary"));
      toast.success(t("context.compacted"));
    } catch (error) {
      toast.error(t("context.compact_failed"), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setCompacting(false);
    }
  }, [opencodeClient, refetchSnapshot, selectedModel, sessionId, workspaceRoot]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const context = await measureOllamaContext(selectedModel.modelID, baseURL);
      queryClient.setQueryData(ollamaQueryKey, context);
      if (context.limit === null) throw new Error(t("context.refresh_no_size"));
      const size = t("context.refreshed", { limit: context.limit.toLocaleString(currentLocale()) });
      if (context.limit >= RECOMMENDED_CONTEXT_TOKENS) toast.success(size);
      else toast.info(size, { description: t(context.saved ? "context.refresh_saved" : "context.refresh_restart") });
    } catch (error) {
      toast.error(t("context.refresh_failed"), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setRefreshing(false);
    }
  }, [baseURL, ollamaQueryKey, queryClient, selectedModel.modelID]);

  const onCreateVariant = useCallback(async () => {
    const providerId = OLLAMA_PROVIDER_CONFIG.providerId;
    setCreatingVariant(true);
    try {
      // Read first: patchConfig replaces the provider block, so continuing
      // without the current one would drop the other installed models.
      const config = await client.getConfig(workspaceId);
      const providers = isRecord(config.opencode?.provider) ? config.opencode.provider : {};
      const variant = await createOllamaVariant(selectedModel.modelID, baseURL);
      const fresh = {
        ...buildLocalProviderConfig({
          providerId,
          name: OLLAMA_PROVIDER_CONFIG.name,
          baseURL,
          modelId: variant.modelId,
          modelName: variant.modelId,
          setDefault: false,
          supportsVision: false,
        }),
        models: { [variant.modelId]: variant.config },
      };
      await client.patchConfig(workspaceId, {
        opencode: { provider: { [providerId]: mergeLocalProviderBlock(providers[providerId], fresh) } },
      });
      await reloadEngineWithDesktopFallback(client, workspaceId);
      await refreshProviderListQueries(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["ollama", "tags"] });
      onModelChange({ providerID: providerId, modelID: variant.modelId });
      toast.success(t("context.variant_created", { model: variant.modelId }));
    } catch (error) {
      toast.error(t("context.variant_failed"), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setCreatingVariant(false);
    }
  }, [baseURL, client, onModelChange, queryClient, selectedModel.modelID, workspaceId]);

  return {
    usedTokens: usage.usedTokens,
    limitTokens,
    compacted: usage.compacted,
    local,
    canCompact: !running && !modelUnavailable && !usage.compacted
      && Boolean(snapshot?.messages.some((message) => message.info.role === "assistant")),
    compacting,
    onCompact,
    onCreateVariant: local && !running && canCreateOllamaVariant(ollamaQuery.data) ? onCreateVariant : undefined,
    creatingVariant,
    onOpen: local ? () => void refetchOllama() : undefined,
    onRefresh: local && !running ? onRefresh : undefined,
    refreshing,
  };
}
