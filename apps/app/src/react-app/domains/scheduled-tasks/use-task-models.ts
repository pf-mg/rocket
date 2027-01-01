import { modelLabel as labelForModel } from "@/lib/model-label";
import { useMemo } from "react";

import { createClient } from "@/app/lib/opencode";
import { getModelBehaviorSummary } from "@/app/lib/model-behavior";
import { resolveProviderOriginFromProvider } from "@/app/lib/provider-origin";
import { resolveWorkspaceEndpoint } from "@/app/lib/workspace-endpoint";
import type { ModelOption } from "@/app/types";
import { useCheckDesktopRestriction } from "@/react-app/domains/cloud/desktop-config-provider";
import { filterEntitledModelOptions, filterExternalModelOptions } from "@/react-app/domains/connections/provider-auth/provider-policy";
import { useExternalProvidersAllowed } from "@/react-app/domains/settings/inference-policy-store";
import { getConnectedProviderItems, useProviderListQuery } from "@/react-app/infra/provider-list-query";
import { useScheduledTasksStore } from "./scheduled-tasks-store";

export type TaskWorkspace = { id: string; name: string; path: string };

/** Models the person may pick for a task, under the same rules as the chat. */
export function useTaskModels(
  workspace: TaskWorkspace | null,
  variants: Array<{ providerID: string; modelID: string; variant?: string | null } | null>,
): ModelOption[] {
  const connection = useScheduledTasksStore((state) => state.connection);
  const endpoint = useMemo(
    () => workspace && connection
      ? resolveWorkspaceEndpoint({ id: workspace.id, workspaceType: "local" }, { baseUrl: connection.baseUrl, token: connection.token })
      : null,
    [connection, workspace],
  );
  const client = useMemo(
    () => endpoint ? createClient(endpoint.opencodeBaseUrl, undefined, { mode: "openwork", token: endpoint.token }) : null,
    [endpoint],
  );
  const { data } = useProviderListQuery({
    client,
    baseUrl: endpoint?.opencodeBaseUrl,
    directory: workspace?.path || undefined,
  });
  const checkRestriction = useCheckDesktopRestriction();
  const restrictToCloud = checkRestriction({ restriction: "allowCustomProviders" });
  const allowExternal = useExternalProvidersAllowed();
  const variantKey = JSON.stringify(variants);

  return useMemo(() => {
    const options = getConnectedProviderItems(data).flatMap((provider) =>
      Object.entries(provider.models ?? {}).map(([id, model]): ModelOption => {
        const chosen = variants.find((entry) => entry?.providerID === provider.id && entry.modelID === id);
        const summary = getModelBehaviorSummary(provider.id, model, chosen?.variant ?? null, provider.name);
        return {
          providerID: provider.id,
          modelID: id,
          title: labelForModel({ id, name: model.name }),
          description: provider.name,
          behaviorTitle: summary.title,
          behaviorLabel: summary.label,
          behaviorDescription: summary.description,
          behaviorValue: summary.value,
          behaviorOptions: summary.options,
          isFree: false,
          origin: resolveProviderOriginFromProvider(provider),
        };
      }));
    return filterExternalModelOptions(
      filterEntitledModelOptions(options, { restrictToCloud, checkRestriction }),
      allowExternal,
    );
    // `variants` is compared by value through `variantKey`.
  }, [allowExternal, checkRestriction, data, restrictToCloud, variantKey]);
}
