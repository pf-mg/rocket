/** @jsxImportSource react */
import { FolderOpen, Pencil } from "lucide-react";

import type { OpenworkServerClient } from "@/app/lib/openwork-server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { WorkspaceRagPanel } from "../settings/panels/workspace-rag-panel";
import {
  LayoutSection,
  LayoutSectionDescription,
  LayoutSectionHeader,
  LayoutSectionItem,
  LayoutSectionItemDescription,
  LayoutSectionItemHeader,
  LayoutSectionItemHeaderActions,
  LayoutSectionItemTitle,
  LayoutSectionTitle,
  LayoutStack,
} from "../settings/settings-layout";

export type WorkspaceSettingsWorkspace = {
  id: string;
  name: string;
  path: string;
  workspaceType: "local" | "remote";
};

export type WorkspaceSettingsViewProps = {
  workspace: WorkspaceSettingsWorkspace | null;
  runtimeWorkspaceId: string | null;
  openworkServerClient: OpenworkServerClient | null;
  onRenameWorkspace: (workspaceId: string) => void;
};

export function WorkspaceSettingsView({
  workspace,
  runtimeWorkspaceId,
  openworkServerClient,
  onRenameWorkspace,
}: WorkspaceSettingsViewProps) {
  const isRemote = workspace?.workspaceType === "remote";

  return (
    <LayoutStack>
      <LayoutSection>
        <LayoutSectionHeader>
          <LayoutSectionTitle>{t("workspace.settings_details_title")}</LayoutSectionTitle>
          <LayoutSectionDescription>{t("workspace.settings_details_desc")}</LayoutSectionDescription>
        </LayoutSectionHeader>

        {workspace ? (
          <div className="flex flex-col gap-4 rounded-2xl border border-dls-border bg-dls-surface p-4">
            <LayoutSectionItem>
              <LayoutSectionItemHeader>
                <LayoutSectionItemTitle>{t("workspace.rename_label")}</LayoutSectionItemTitle>
                <LayoutSectionItemDescription>{workspace.name}</LayoutSectionItemDescription>
                <LayoutSectionItemHeaderActions>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => onRenameWorkspace(workspace.id)}
                  >
                    <Pencil size={12} />
                    {t("workspace_list.edit_name")}
                  </Button>
                </LayoutSectionItemHeaderActions>
              </LayoutSectionItemHeader>
            </LayoutSectionItem>

            <LayoutSectionItem>
              <LayoutSectionItemHeader>
                <LayoutSectionItemTitle>{t("workspace.settings_path_label")}</LayoutSectionItemTitle>
                <LayoutSectionItemDescription>
                  <span className="flex items-center gap-1.5 break-all font-mono text-xs">
                    <FolderOpen size={12} className="shrink-0" />
                    {workspace.path || "—"}
                  </span>
                </LayoutSectionItemDescription>
              </LayoutSectionItemHeader>
            </LayoutSectionItem>

            <LayoutSectionItem>
              <LayoutSectionItemHeader>
                <LayoutSectionItemTitle>{t("workspace.settings_type_label")}</LayoutSectionItemTitle>
                <LayoutSectionItemDescription>
                  <Badge variant="secondary">
                    {isRemote ? t("workspace.remote_badge") : t("workspace.local_badge")}
                  </Badge>
                </LayoutSectionItemDescription>
              </LayoutSectionItemHeader>
            </LayoutSectionItem>
          </div>
        ) : (
          <LayoutSectionItemDescription>
            {t("settings.no_active_workspace")}
          </LayoutSectionItemDescription>
        )}
      </LayoutSection>

      <WorkspaceRagPanel
        client={openworkServerClient}
        workspaceId={runtimeWorkspaceId ?? workspace?.id ?? null}
        isRemote={isRemote}
      />
    </LayoutStack>
  );
}
