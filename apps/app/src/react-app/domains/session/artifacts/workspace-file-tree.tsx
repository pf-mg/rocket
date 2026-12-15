/** @jsxImportSource react */
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileTree, useFileTree, useFileTreeSearch } from "@pierre/trees/react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Search } from "lucide-react";

import type { OpenworkServerClient, OpenworkWorkspaceCatalogEntry } from "@/app/lib/openwork-server";
import { formatBytes } from "@/app/utils";
import { useSessionActivityStore } from "@/react-app/domains/session/status/session-activity-store";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { currentLocale, t } from "@/i18n";
import { cn } from "@/lib/utils";

const TREE_CSS = `
  :host {
    --trees-bg-override: transparent;
    --trees-selected-bg-override: color-mix(in srgb, currentColor 12%, transparent);
    --trees-hover-bg-override: color-mix(in srgb, currentColor 7%, transparent);
    --trees-border-color-override: color-mix(in srgb, currentColor 14%, transparent);
    --trees-font-family-override: var(--font-sans);
    --trees-font-size-override: 12px;
  }
  button[data-type='item'] { border-radius: 5px; }
  /* Menus with .ow-context-menu-left open leftwards from the anchor instead
     of overflowing past the tree host. The host carries relative positioning
     (see the FileTree className) so Pierre's absolute shadow anchor positions
     against the tree box even when the tree is a narrow column next to a
     preview. Right-click menus otherwise keep Pierre's default placement.
     Vertical/horizontal clamping for rows near an edge is applied inline by
     clampContextMenuToHost once the menu is mounted. */
  slot[name='context-menu']::slotted(.ow-context-menu-left) {
    transform: translateX(-100%);
  }
`;

/** Gap kept between a clamped context menu and the bounds it is clamped to. */
export const CONTEXT_MENU_VIEWPORT_MARGIN = 8;

export type ContextMenuBox = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

/**
 * Pierre anchors every context menu at the row/pointer top and lets it grow
 * downwards, so menus for rows near the bottom edge were clipped by the tree
 * host (which is `overflow-hidden`). Returns the translation needed to keep
 * the measured menu box inside `bounds`, preferring a nudge over a flip.
 */
export function computeContextMenuShift(
  rect: ContextMenuBox,
  bounds: ContextMenuBox,
  margin = CONTEXT_MENU_VIEWPORT_MARGIN,
): { x: number; y: number } {
  const minLeft = bounds.left + margin;
  const maxRight = bounds.right - margin;
  const minTop = bounds.top + margin;
  const maxBottom = bounds.bottom - margin;

  let x = 0;
  let y = 0;
  if (rect.right > maxRight) x = maxRight - rect.right;
  if (rect.left + x < minLeft) x = minLeft - rect.left;
  if (rect.bottom > maxBottom) y = maxBottom - rect.bottom;
  if (rect.top + y < minTop) y = minTop - rect.top;

  return { x, y };
}

function clampContextMenuToHost(menu: HTMLElement, openLeft: boolean) {
  if (!menu.isConnected) return;
  const rect = menu.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;

  const host = menu.parentElement?.getBoundingClientRect();
  const viewport = {
    top: 0,
    left: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
  };
  // Keep the menu inside both the viewport and the tree host. The host clips
  // its absolute children, so a menu may be partially visible while still
  // overflowing the viewport (e.g. under a preview pane).
  const bounds = host
    ? {
      top: Math.max(viewport.top, host.top),
      left: Math.max(viewport.left, host.left),
      right: Math.min(viewport.right, host.right),
      bottom: Math.min(viewport.bottom, host.bottom),
    }
    : viewport;

  const shift = computeContextMenuShift(rect, bounds);
  if (shift.x === 0 && shift.y === 0) return;
  menu.style.transform = `${openLeft ? "translateX(-100%) " : ""}translate(${shift.x}px, ${shift.y}px)`;
}

function scheduleContextMenuClamp(menu: HTMLElement, openLeft: boolean) {
  // The slot content is attached right after render() returns, so a microtask
  // runs once it is laid out and before the menu is painted.
  if (typeof queueMicrotask === "function") {
    queueMicrotask(() => clampContextMenuToHost(menu, openLeft));
    return;
  }
  clampContextMenuToHost(menu, openLeft);
}

export type WorkspaceFileAction = {
  id: string;
  label: string;
  run: (entry: OpenworkWorkspaceCatalogEntry) => void;
};

type WorkspaceFileTreeProps = {
  client: OpenworkServerClient;
  workspaceId: string;
  sessionId?: string | null;
  workspaceName: string;
  selectedPath: string;
  onOpenFile: (entry: OpenworkWorkspaceCatalogEntry) => void;
  fileActions?: readonly WorkspaceFileAction[];
  className?: string;
  /**
   * Narrow trees next to a file preview flip every menu left: anything
   * opening rightwards slides under the preview, whose plugin surfaces
   * (e.g. the PDF viewer) always paint on top. Full-width trees keep
   * Pierre's default for right-clicks and flip only the "..." trigger.
   */
  flipAllMenusLeft?: boolean;
  style?: CSSProperties;
};

/**
 * Pierre slots context-menu content into the tree host's light DOM, so the
 * document stylesheet (Tailwind) applies. Built imperatively because the
 * composition API expects a plain HTMLElement.
 */
function buildFileContextMenu(
  entry: OpenworkWorkspaceCatalogEntry,
  actions: readonly WorkspaceFileAction[],
  close: () => void,
  openLeft: boolean,
) {
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  menu.className = cn(
    "bg-popover text-popover-foreground min-w-32 rounded-lg border border-border p-1 shadow-md",
    openLeft && "ow-context-menu-left",
  );
  for (const action of actions) {
    const item = document.createElement("button");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.className = "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground flex w-full items-center rounded-md px-2 py-1.5 text-start text-[11px] leading-5 outline-none";
    item.textContent = action.label;
    item.addEventListener("click", () => {
      close();
      action.run(entry);
    });
    menu.appendChild(item);
  }
  scheduleContextMenuClamp(menu, openLeft);
  return menu;
}

function treePath(entry: OpenworkWorkspaceCatalogEntry) {
  return entry.kind === "dir" ? `${entry.path}/` : entry.path;
}

export function isHiddenWorkspacePath(path: string): boolean {
  return path
    .split("/")
    .some((segment) => segment.startsWith(".") && segment.length > 1);
}

type FileTreeTooltip = {
  path: string;
  x: number;
  y: number;
  below: boolean;
};

function rowPathFromPointer(event: ReactPointerEvent<HTMLElement>): { path: string; row: HTMLElement } | null {
  const nativeEvent = event.nativeEvent;
  if (nativeEvent.pointerType === "touch") return null;
  for (const node of nativeEvent.composedPath()) {
    if (!(node instanceof HTMLElement)) continue;
    if (node.getAttribute("data-type") !== "item") continue;
    const path = node.getAttribute("data-item-path");
    if (!path) return null;
    return { path: path.replace(/\/$/, ""), row: node };
  }
  return null;
}

function formatEntryTooltipMeta(entry: OpenworkWorkspaceCatalogEntry) {
  const modified = t("panel.file_modified_at", {
    date: new Date(entry.mtimeMs).toLocaleString(currentLocale()),
  });
  return entry.kind === "file" ? `${formatBytes(entry.size)} · ${modified}` : modified;
}

export function WorkspaceFileTree({ client, workspaceId, sessionId, workspaceName, selectedPath, onOpenFile, fileActions, className, flipAllMenusLeft = false, style }: WorkspaceFileTreeProps) {
  const query = useQuery({
    queryKey: ["workspace-file-tree", workspaceId] as const,
    queryFn: () => client.listWorkspaceFiles(workspaceId),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const sessionStatus = useSessionActivityStore(
    (state) => (sessionId ? state.statusesByWorkspaceId[workspaceId]?.[sessionId] ?? "idle" : "idle"),
  );
  const prevSessionStatusRef = useRef(sessionStatus);
  const refetchFiles = query.refetch;
  useEffect(() => {
    const prev = prevSessionStatusRef.current;
    prevSessionStatusRef.current = sessionStatus;
    // After a prompt run finishes (running -> settled), refresh the file
    // listing so newly created files appear without a manual refresh.
    const wasRunning = prev === "thinking" || prev === "responding";
    const isSettled = sessionStatus === "idle" || sessionStatus === "error" || sessionStatus === "waiting";
    if (wasRunning && isSettled && sessionId) {
      void refetchFiles();
    }
  }, [sessionStatus, sessionId, refetchFiles]);
  const entries = useMemo(
    () => (query.data?.items ?? []).filter((entry) => !isHiddenWorkspacePath(entry.path)),
    [query.data],
  );
  const entriesByPath = useMemo(() => new Map(entries.map((entry) => [entry.path, entry])), [entries]);
  const entriesByPathRef = useRef(entriesByPath);
  entriesByPathRef.current = entriesByPath;
  const [tooltip, setTooltip] = useState<FileTreeTooltip | null>(null);
  const tooltipPathRef = useRef<string | null>(null);
  const hideTooltip = () => {
    if (tooltipPathRef.current === null) return;
    tooltipPathRef.current = null;
    setTooltip(null);
  };
  const updateTooltip = (event: ReactPointerEvent<HTMLElement>) => {
    const hit = rowPathFromPointer(event);
    const entry = hit ? entriesByPathRef.current.get(hit.path) : undefined;
    if (!hit || !entry) {
      hideTooltip();
      return;
    }
    const rect = hit.row.getBoundingClientRect();
    const below = rect.bottom + 88 <= window.innerHeight;
    const y = below ? rect.bottom + 6 : rect.top - 6;
    const tooltipMaxWidth = Math.max(120, Math.min(320, window.innerWidth - 16));
    const x = Math.max(8, Math.min(rect.left + 8, window.innerWidth - tooltipMaxWidth - 8));
    if (tooltipPathRef.current !== entry.path) {
      tooltipPathRef.current = entry.path;
      setTooltip({ path: entry.path, x, y, below });
      return;
    }
    setTooltip((previous) => (
      previous && previous.x === x && previous.y === y && previous.below === below
        ? previous
        : { path: entry.path, x, y, below }
    ));
  };
  const tooltipEntry = tooltip ? entriesByPath.get(tooltip.path) : undefined;
  const tooltipName = tooltipEntry ? (tooltipEntry.path.split("/").pop() || tooltipEntry.path) : "";
  const tooltipDir = tooltipEntry && tooltipEntry.path.includes("/")
    ? tooltipEntry.path.slice(0, tooltipEntry.path.lastIndexOf("/"))
    : "";
  const fileActionsRef = useRef(fileActions);
  fileActionsRef.current = fileActions;
  const openLeftRef = useRef(flipAllMenusLeft);
  openLeftRef.current = flipAllMenusLeft;
  const paths = useMemo(() => entries.map(treePath), [entries]);
  const { model } = useFileTree({
    // useFileTree captures options on first render, so callbacks read refs.
    composition: {
      contextMenu: {
        triggerMode: "both",
        buttonVisibility: "when-needed",
        render: (item, context) => {
          if (item.kind !== "file") return null;
          const entry = entriesByPathRef.current.get(item.path.replace(/\/$/, ""));
          const actions = fileActionsRef.current ?? [];
          if (!entry || entry.kind !== "file" || actions.length === 0) return null;
          // The "..." trigger sits at the row's right edge (data-type
          // "context-menu-trigger") and always flips left; right-clicks
          // anchor at the pointer and flip left only next to a preview.
          const openLeft = context.anchorElement?.getAttribute("data-type") === "context-menu-trigger" || openLeftRef.current;
          return buildFileContextMenu(entry, actions, () => context.close(), openLeft);
        },
      },
    },
    density: "compact",
    fileTreeSearchMode: "hide-non-matches",
    flattenEmptyDirectories: true,
    initialExpansion: 1,
    onSelectionChange: (selectedPaths) => {
      const path = selectedPaths.at(-1)?.replace(/\/$/, "");
      const entry = path ? entriesByPathRef.current.get(path) : undefined;
      if (entry?.kind === "file") onOpenFile(entry);
    },
    paths: [],
    search: false,
    unsafeCSS: TREE_CSS,
  });
  const search = useFileTreeSearch(model);

  useEffect(() => model.resetPaths(paths), [model, paths]);

  useEffect(() => {
    const selected = model.getItem(selectedPath);
    if (!selected) return;
    for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect();
    selected.select();
  }, [model, paths, selectedPath]);

  return (
    <aside
      className={cn(
        "flex h-full min-h-0 w-40 shrink-0 flex-col border-r border-border bg-muted/20",
        className,
      )}
      style={style}
      data-workspace-file-tree
      data-workspace-file-count={entries.length}
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-1.5">
        <InputGroup className="h-7 min-w-0 flex-1 bg-background">
          <InputGroupAddon align="inline-start"><Search /></InputGroupAddon>
          <InputGroupInput
            aria-label={t("panel.search_workspace_files", { name: workspaceName })}
            placeholder={t("panel.search_files")}
            value={search.value}
            onChange={(event) => {
              const value = event.target.value;
              if (value.trim()) search.setValue(value);
              else search.close();
            }}
          />
        </InputGroup>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("panel.refresh_workspace_files")}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className={cn(query.isFetching && "animate-spin")} />
        </Button>
      </div>
      {query.isError ? (
        <p className="p-3 text-xs text-destructive">{t("panel.workspace_files_error")}</p>
      ) : (
        <FileTree
          model={model}
          aria-label={t("panel.search_workspace_files", { name: workspaceName })}
          className="relative min-h-0 flex-1 overflow-hidden"
          style={{ ["--trees-fg-override" as string]: "var(--foreground)" }}
          onPointerMove={updateTooltip}
          onPointerLeave={hideTooltip}
          onPointerDown={hideTooltip}
          onWheel={hideTooltip}
        />
      )}
      {query.data?.truncated ? (
        <p className="border-t border-border px-2 py-1 text-[10px] text-muted-foreground">{t("panel.workspace_files_truncated")}</p>
      ) : null}
      {tooltip && tooltipEntry && typeof document !== "undefined"
        ? createPortal(
          <div
            role="tooltip"
            data-workspace-file-tooltip
            className="pointer-events-none fixed z-[100] max-w-xs rounded-lg bg-foreground px-2.5 py-1.5 text-xs leading-4 text-background shadow-md"
            style={{
              left: tooltip.x,
              top: tooltip.y,
              maxWidth: "min(20rem, calc(100vw - 16px))",
              transform: tooltip.below ? undefined : "translateY(-100%)",
            }}
          >
            <div className="font-medium break-all">{tooltipName}</div>
            {tooltipDir ? <div className="mt-0.5 break-all text-background/65">{tooltipDir}</div> : null}
            <div className="mt-0.5 text-background/65">{formatEntryTooltipMeta(tooltipEntry)}</div>
          </div>,
          document.body,
        )
        : null}
    </aside>
  );
}
