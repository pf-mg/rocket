/** @jsxImportSource react */
import * as React from "react";
import { FileText, X } from "lucide-react";

import { openDesktopPath, revealDesktopItemInDir } from "@/app/lib/desktop";
import type { OpenworkServerClient, OpenworkWorkspaceCatalogEntry } from "@/app/lib/openwork-server";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { t } from "@/i18n";
import { usePlatform } from "@/react-app/kernel/platform";

import { openTargetFromWorkspaceFile } from "../artifacts/open-target";
import { WorkspaceFileTree, type WorkspaceFileAction } from "../artifacts/workspace-file-tree";
import { usePanelTabStore } from "./panel-tab-store";

export function handlePanelEscape(key: string, onClose: () => void) {
  if (key !== "Escape") return false;
  onClose();
  return true;
}

export function workspaceNameFromRoot(workspaceRoot: string): string {
  return workspaceRoot.split(/[/\\]/).filter(Boolean).pop() ?? "Workspace";
}

export function workspaceFileName(path: string): string {
  return path.split("/").pop() ?? path;
}

export function absoluteWorkspacePath(root: string, path: string): string {
  const cleanRoot = root.trim().replace(/[/\\]+$/, "");
  const cleanPath = path.trim().replace(/^\.\//, "");

  return cleanRoot ? `${cleanRoot}/${cleanPath}` : cleanPath;
}

export type PanelFileActionDeps = {
  copyText: (text: string) => void;
  openPath: (absolutePath: string) => void;
  revealPath: (absolutePath: string) => void;
  canUseDesktopActions: boolean;
};

export function getPanelFileActions(
  workspaceRoot: string,
  deps: PanelFileActionDeps,
): readonly WorkspaceFileAction[] {
  const actions: WorkspaceFileAction[] = [
    {
      id: "copy-name",
      label: t("panel.copy_file_name"),
      run: (entry) => deps.copyText(workspaceFileName(entry.path)),
    },
    {
      id: "copy-relative",
      label: t("panel.copy_relative_path"),
      run: (entry) => deps.copyText(entry.path),
    },
    {
      id: "copy-full",
      label: t("panel.copy_full_path"),
      run: (entry) => deps.copyText(absoluteWorkspacePath(workspaceRoot, entry.path)),
    },
  ];

  if (deps.canUseDesktopActions) {
    actions.push(
      {
        id: "open-default",
        label: t("panel.open_externally"),
        run: (entry) => deps.openPath(absoluteWorkspacePath(workspaceRoot, entry.path)),
      },
      {
        id: "reveal",
        label: t("panel.show_in_folder"),
        run: (entry) => deps.revealPath(absoluteWorkspacePath(workspaceRoot, entry.path)),
      },
    );
  }

  return actions;
}

type PanelEmptyProps = {
  sessionId: string;
  client: OpenworkServerClient | null;
  workspaceId: string | null;
  workspaceRoot: string;
  isRemoteWorkspace?: boolean;
  onClose?: () => void;
};

/**
 * Empty right-panel state. There is no intermediate destination chooser:
 * Browser, Files and Library each have their own rail icon, so an empty
 * panel always means "no tab open" and directly shows the current
 * workspace's file browser instead of a session-only artifact list.
 */
export function PanelEmpty({ sessionId, client, workspaceId, workspaceRoot, isRemoteWorkspace = false, onClose }: PanelEmptyProps) {
  const platform = usePlatform();
  const workspaceName = React.useMemo(
    () => workspaceNameFromRoot(workspaceRoot),
    [workspaceRoot],
  );
  const canUseDesktopActions = !isRemoteWorkspace && platform.capabilities.revealInFileManager;

  const openWorkspaceFile = React.useCallback((entry: OpenworkWorkspaceCatalogEntry) => {
    if (entry.kind !== "file") return;
    const nextTarget = openTargetFromWorkspaceFile(entry.path, {
      size: entry.size,
      updatedAt: entry.mtimeMs,
    });
    if (!nextTarget) return;
    usePanelTabStore.getState().openTab(sessionId, {
      id: nextTarget.id,
      type: "artifact",
      label: nextTarget.name,
      preview: nextTarget.preview,
      target: nextTarget,
    });
  }, [sessionId]);

  const copyText = React.useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("panel.copied_to_clipboard"));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t("panel.copy_failed"));
    }
  }, []);

  const openPath = React.useCallback(async (absolutePath: string) => {
    try {
      await openDesktopPath(absolutePath);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t("panel.open_failed"));
    }
  }, []);

  const revealPath = React.useCallback(async (absolutePath: string) => {
    try {
      await revealDesktopItemInDir(absolutePath);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t("panel.reveal_failed"));
    }
  }, []);

  const fileActions = React.useMemo(
    () => getPanelFileActions(workspaceRoot, {
      copyText: (text) => void copyText(text),
      openPath: (absolutePath) => void openPath(absolutePath),
      revealPath: (absolutePath) => void revealPath(absolutePath),
      canUseDesktopActions,
    }),
    [canUseDesktopActions, copyText, openPath, revealPath, workspaceRoot],
  );

  if (!client || !workspaceId) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6">
        <div className="m-auto max-w-sm text-center">
          <span className="mx-auto mb-4 flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <FileText aria-hidden="true" />
          </span>
          <h2 className="text-base font-medium text-foreground">{t("panel.no_files_title")}</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {t("panel.no_files_desc")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
        <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{t("panel.workspace_files")}</h2>
        {onClose ? (
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close panel"
          >
            <X />
          </Button>
        ) : null}
      </div>
      <WorkspaceFileTree
        client={client}
        workspaceId={workspaceId}
        sessionId={sessionId}
        workspaceName={workspaceName}
        selectedPath=""
        onOpenFile={openWorkspaceFile}
        fileActions={fileActions}
        className="h-auto w-full flex-1 border-r-0"
      />
      <p className="shrink-0 border-t border-border px-4 py-2 text-center text-xs leading-5 text-muted-foreground">
        {t("panel.workspace_files_hint")}
      </p>
    </div>
  );
}
