/** @jsxImportSource react */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Eye, FolderOpen, Loader2 } from "lucide-react";

import type { DesktopApplication } from "@/app/lib/desktop";
import { getDesktopApplicationsForFile, openDesktopWithApp } from "@/app/lib/desktop";
import { t } from "@/i18n";
import { resolveLocalTargetPath, type OpenTarget } from "@/react-app/domains/session/artifacts/open-target";
import { usePlatform } from "@/react-app/kernel/platform";
import { useWorkspaceMaybe } from "@/react-app/shell/workspace-provider";
import type { OpenTargetOptions } from "@/lib/target-provider";

const VIEWPORT_MARGIN = 8;

const SUPPORTED_PANEL_PREVIEWS = new Set(["markdown", "code", "sheet", "slides", "document", "image", "pdf", "html", "text"]);

type LinkActionMenuProps = {
  target: OpenTarget;
  anchorRect: DOMRect;
  onOpenTarget: (target: OpenTarget, options?: OpenTargetOptions) => void;
  onClose: () => void;
};

export function LinkActionMenu({ target, anchorRect, onOpenTarget, onClose }: LinkActionMenuProps) {
  const platform = usePlatform();
  const menuRef = useRef<HTMLDivElement>(null);
  const [apps, setApps] = useState<DesktopApplication[] | null>(null);
  const [appsLoading, setAppsLoading] = useState(false);
  const workspaceRoot = useWorkspaceMaybe()?.selectedWorkspaceRoot ?? "";
  const localTarget = resolveLocalTargetPath(workspaceRoot, target.value);
  // The panel reads files through the workspace server, which stops at its root.
  const canOpenInPanel = target.kind === "file" && !localTarget.outsideWorkspace && SUPPORTED_PANEL_PREVIEWS.has(target.preview);
  const canOpenExternally = platform.capabilities.revealInFileManager && target.kind === "file";

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [onClose]);

  useEffect(() => {
    if (!canOpenExternally) return;
    setAppsLoading(true);
    let cancelled = false;
    void (async () => {
      try {
        const result = await getDesktopApplicationsForFile(target.value);
        if (!cancelled) {
          setApps(result.slice(0, 12));
        }
      } catch {
        if (!cancelled) setApps([]);
      } finally {
        if (!cancelled) setAppsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [canOpenExternally, target.value]);

  const handleOpenDefault = () => {
    onOpenTarget(target, { external: true });
    onClose();
  };

  const handleOpenInPanel = () => {
    onOpenTarget(target);
    onClose();
  };

  const handleReveal = () => {
    onOpenTarget(target, { external: true, reveal: true });
    onClose();
  };

  const handleOpenWithApp = async (app: DesktopApplication) => {
    try {
      await openDesktopWithApp(localTarget.path, app.appPath);
    } catch {
      // fall back to default open
      onOpenTarget(target, { external: true });
    }
    onClose();
  };

  const [position, setPosition] = useState({ top: anchorRect.bottom + 4, left: anchorRect.left });
  // The height changes when the app list arrives, so measure again then.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    setPosition({
      top: Math.max(VIEWPORT_MARGIN, Math.min(anchorRect.bottom + 4, window.innerHeight - height - VIEWPORT_MARGIN)),
      left: Math.max(VIEWPORT_MARGIN, Math.min(anchorRect.left, window.innerWidth - width - VIEWPORT_MARGIN)),
    });
  }, [anchorRect, apps, appsLoading]);

  return createPortal(
    <div
      ref={menuRef}
      className="fixed z-50 min-w-52 max-w-72 rounded-lg border border-border bg-popover/95 p-1 shadow-lg backdrop-blur-xl"
      style={position}
    >
      {canOpenExternally ? (
        <button
          type="button"
          onClick={handleOpenDefault}
          className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-foreground/10"
        >
          <ExternalLink className="size-4 shrink-0" />
          {t("panel.open_default_app")}
        </button>
      ) : null}
      {canOpenInPanel ? (
        <button
          type="button"
          onClick={handleOpenInPanel}
          className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-foreground/10"
        >
          <Eye className="size-4 shrink-0" />
          {t("chat.open_file_in_panel")}
        </button>
      ) : null}
      {canOpenExternally ? (
        <button
          type="button"
          onClick={handleReveal}
          className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-foreground/10"
        >
          <FolderOpen className="size-4 shrink-0" />
          {t("panel.show_in_folder")}
        </button>
      ) : null}
      {canOpenExternally && apps && apps.length > 0 ? (
        <>
          <div className="my-1 h-px bg-foreground/5" />
          <div className="max-h-48 overflow-y-auto">
            {apps.map((app) => (
              <button
                key={app.appPath}
                type="button"
                onClick={() => void handleOpenWithApp(app)}
                className="flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
              >
                {app.icon ? (
                  <img src={app.icon} alt="" className="size-4 shrink-0 object-contain" />
                ) : (
                  <span className="size-4 shrink-0" />
                )}
                <span className="truncate">{app.name}</span>
              </button>
            ))}
          </div>
        </>
      ) : appsLoading ? (
        <>
          <div className="my-1 h-px bg-foreground/5" />
          <div className="flex items-center gap-2 px-3 py-1.5 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 shrink-0 animate-spin" />
            {t("chat.loading_apps")}
          </div>
        </>
      ) : null}
    </div>,
    document.body,
  );
}
