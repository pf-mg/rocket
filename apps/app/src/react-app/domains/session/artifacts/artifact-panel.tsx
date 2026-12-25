/** @jsxImportSource react */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Ellipsis, ExternalLink, FolderOpen, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";

import type { OpenworkServerClient, OpenworkWorkspaceCatalogEntry } from "@/app/lib/openwork-server";
import { openDesktopPath, revealDesktopItemInDir } from "@/app/lib/desktop";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { usePlatform } from "@/react-app/kernel/platform";
import { type ArtifactPanelTab, usePanelTabStore } from "../panel/panel-tab-store";
import { isCollectibleArtifactTarget, openTargetFromWorkspaceFile, type BinaryData, type Data, type OpenTarget, type TextData } from "./open-target";
import { HTMLPreview, ImagePreview, MarkdownPreview, PdfPreview, PlainText, PreviewError, PreviewLoading, PreviewUnavailable } from "./preview";
import { officeKindForPath } from "./office/office-package-check";
import { knownFileVersion, rememberSavedVersion, spreadsheetDraftKey } from "./spreadsheet-drafts";
import { structuredDataKindForPath } from "./structured-data";
import { StructuredDataTree } from "./structured-data-tree";

const ArtifactTextEditor = lazy(() =>
  import("./artifact-text-editor").then((module) => ({ default: module.ArtifactTextEditor })),
);
const ArtifactSpreadsheetEditor = lazy(() =>
  import("./artifact-spreadsheet-editor").then((module) => ({ default: module.ArtifactSpreadsheetEditor })),
);
const ArtifactCodeView = lazy(() =>
  import("./artifact-code-view").then((module) => ({ default: module.ArtifactCodeView })),
);
const OfficePreview = lazy(() =>
  import("./office/office-preview").then((module) => ({ default: module.OfficePreview })),
);
const WorkspaceFileTree = lazy(() =>
  import("./workspace-file-tree").then((module) => ({ default: module.WorkspaceFileTree })),
);

const EMPTY_TRANSCRIPT_TARGETS: OpenTarget[] = [];
const WORKSPACE_TREE_WIDTH_STORAGE_KEY = "openwork:workspace-file-tree-width";
const WORKSPACE_TREE_DEFAULT_WIDTH = 200;
const WORKSPACE_TREE_MIN_WIDTH = 140;
const WORKSPACE_TREE_MAX_WIDTH = 480;
const WORKSPACE_TREE_MIN_PREVIEW_WIDTH = 240;

function clampWorkspaceTreeWidth(width: number, containerWidth?: number) {
  const maxWidth = containerWidth && containerWidth > 0
    ? Math.max(WORKSPACE_TREE_MIN_WIDTH, Math.min(WORKSPACE_TREE_MAX_WIDTH, containerWidth - WORKSPACE_TREE_MIN_PREVIEW_WIDTH))
    : WORKSPACE_TREE_MAX_WIDTH;
  return Math.min(maxWidth, Math.max(WORKSPACE_TREE_MIN_WIDTH, Math.round(width)));
}

function readStoredWorkspaceTreeWidth() {
  try {
    if (typeof window === "undefined") return WORKSPACE_TREE_DEFAULT_WIDTH;
    const stored = Number(window.localStorage.getItem(WORKSPACE_TREE_WIDTH_STORAGE_KEY));
    return Number.isFinite(stored) && stored > 0
      ? clampWorkspaceTreeWidth(stored)
      : WORKSPACE_TREE_DEFAULT_WIDTH;
  } catch {
    return WORKSPACE_TREE_DEFAULT_WIDTH;
  }
}
type ArtifactPanelProps = {
  sessionId: string;
  tab: ArtifactPanelTab;
  client: OpenworkServerClient | null;
  workspaceId: string | null;
  workspaceRoot: string;
  isRemoteWorkspace?: boolean;
  onClose: () => void;
  /** Reports text not saved yet. Spreadsheet edits are in the drafts store. */
  onUnsavedChange?: (unsaved: boolean) => void;
};

type ArtifactPanelViewProps = {
  sessionId: string;
  client: OpenworkServerClient;
  workspaceId: string;
  workspaceRoot: string;
  isRemoteWorkspace?: boolean;
  target: OpenTarget;
  onClose: () => void;
  /** Reports text not saved yet. Spreadsheet edits are in the drafts store. */
  onUnsavedChange?: (unsaved: boolean) => void;
};

type ArtifactQueryState =
  | (TextData & { updatedAt: number | null })
  | (BinaryData & { contentType: string | null; updatedAt: number | null });

// Carries its target: the mutation outlives a tab switch, and must not follow it.
type SaveArtifactInput = Data & { target: OpenTarget; baseUpdatedAt: number | null };

function absoluteWorkspacePath(root: string, path: string) {
  const cleanRoot = root.trim().replace(/[/\\]+$/, "");
  const cleanPath = path.trim().replace(/^\.\//, "");
  
  return cleanRoot ? `${cleanRoot}/${cleanPath}` : cleanPath;
}

function isTextContent(target: OpenTarget): boolean {
  return ["markdown", "code", "text", "sheet", "html"].includes(target.preview) && !/\.(xlsx|xls|ods)$/i.test(target.value);
}

export function ArtifactPanel({ sessionId, tab, client, workspaceId, workspaceRoot, isRemoteWorkspace = false, onClose, onUnsavedChange }: ArtifactPanelProps) {
  const transcriptTargets = usePanelTabStore((state) => state.transcriptArtifactTargets[sessionId] ?? EMPTY_TRANSCRIPT_TARGETS);
  const artifactTargets = useMemo(() => transcriptTargets.filter(isCollectibleArtifactTarget), [transcriptTargets]);
  const target = tab.target ?? artifactTargets.find((item) => item.id === tab.id) ?? null;

  if (!target || !client || !workspaceId) {
    return null;
  }

  return (
    <ArtifactPanelView
      sessionId={sessionId}
      client={client}
      workspaceId={workspaceId}
      workspaceRoot={workspaceRoot}
      isRemoteWorkspace={isRemoteWorkspace}
      target={target}
      onClose={onClose}
      onUnsavedChange={onUnsavedChange}
    />
  );
}

function ArtifactPanelView({ sessionId, client, workspaceId, workspaceRoot, isRemoteWorkspace = false, target, onClose, onUnsavedChange }: ArtifactPanelViewProps) {
  const platform = usePlatform();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [treeOpen, setTreeOpen] = useState(true);
  const [treeWidth, setTreeWidth] = useState(readStoredWorkspaceTreeWidth);
  const [treeResizing, setTreeResizing] = useState(false);
  const [draft, setDraft] = useState("");
  const structuredKind = target.preview === "code" ? structuredDataKindForPath(target.value) : null;
  const [structuredView, setStructuredView] = useState<"tree" | "code">(structuredKind ? "tree" : "code");
  const draftKey = spreadsheetDraftKey(workspaceId, target.id);
  const officeKind = target.kind === "file" ? officeKindForPath(target.value) : null;
  const lastSyncedRef = useRef<string | null>(null);
  const failedDraftRef = useRef<string | null>(null);
  const diagramSource = target.kind === "file"
    ? /\.mmd$/i.test(target.value)
      ? "mermaid" as const
      : /\.(?:gv|dot)$/i.test(target.value)
        ? "graphviz" as const
        : null
    : null;
  // Plain text opens directly in CodeMirror. Markdown and HTML default to
  // their rendered previews and retain the existing Edit toggle.
  const isDirectTextEdit = isTextContent(target) && target.preview === "text";
  const isDirectCodeEdit = target.kind === "file" && target.preview === "code";
  const canUseDesktopWorkspaceActions = !isRemoteWorkspace && platform.capabilities.revealInFileManager;
  const canUseDesktopFileActions = target.kind === "file" && canUseDesktopWorkspaceActions;
  const workspaceName = workspaceRoot.split(/[/\\]/).filter(Boolean).pop() ?? "Workspace";
  const treeLayoutRef = useRef<HTMLDivElement>(null);
  const treeResizeCleanupRef = useRef<(() => void) | null>(null);

  const stopTreeResize = useCallback(() => {
    treeResizeCleanupRef.current?.();
    treeResizeCleanupRef.current = null;
    setTreeResizing(false);
    if (typeof document === "undefined") return;
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
  }, []);

  useEffect(() => {
    return () => stopTreeResize();
  }, [stopTreeResize]);

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKSPACE_TREE_WIDTH_STORAGE_KEY, String(treeWidth));
    } catch {
      // Ignore storage failures (private windows, quota, etc.).
    }
  }, [treeWidth]);

  const startTreeResize = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    stopTreeResize();
    setTreeResizing(true);
    const containerWidth = treeLayoutRef.current?.getBoundingClientRect().width;
    const startX = event.clientX;
    const startWidth = treeWidth;
    const handleMove = (moveEvent: PointerEvent) => {
      setTreeWidth(clampWorkspaceTreeWidth(startWidth + (moveEvent.clientX - startX), containerWidth));
    };
    const handleStop = () => stopTreeResize();
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleStop);
    window.addEventListener("pointercancel", handleStop);
    treeResizeCleanupRef.current = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleStop);
      window.removeEventListener("pointercancel", handleStop);
    };
    if (typeof document !== "undefined") {
      Object.assign(document.body.style, { cursor: "col-resize", userSelect: "none" });
    }
    event.preventDefault();
  }, [stopTreeResize, treeWidth]);

  const adjustTreeWidth = useCallback((delta: number) => {
    const containerWidth = treeLayoutRef.current?.getBoundingClientRect().width;
    setTreeWidth((current) => clampWorkspaceTreeWidth(current + delta, containerWidth));
  }, []);

  const setTreeWidthWithinLayout = useCallback((width: number) => {
    const containerWidth = treeLayoutRef.current?.getBoundingClientRect().width;
    setTreeWidth(clampWorkspaceTreeWidth(width, containerWidth));
  }, []);

  useEffect(() => {
    const layout = treeLayoutRef.current;
    if (!layout || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const containerWidth = layout.getBoundingClientRect().width;
      setTreeWidth((current) => clampWorkspaceTreeWidth(current, containerWidth));
    });
    observer.observe(layout);
    return () => observer.disconnect();
  }, []);

  const openWorkspaceFile = (entry: { path: string; size: number; mtimeMs: number }) => {
    const nextTarget = openTargetFromWorkspaceFile(entry.path, { size: entry.size, updatedAt: entry.mtimeMs });
    if (!nextTarget) return;
    usePanelTabStore.getState().openTab(sessionId, {
      id: nextTarget.id,
      type: "artifact",
      label: nextTarget.name,
      preview: nextTarget.preview,
      target: nextTarget,
    });
  };

  const { data, error, isError, isLoading } = useQuery<ArtifactQueryState>({
    queryKey: ["artifact-panel", workspaceId, target.id, target.updatedAt ?? null] as const,
    queryFn: async () => {
      if (target.kind === "url") {
        throw new Error(t("panel.error_url_target"));
      }
      else if (target.exists === false) {
        throw new Error(t("panel.error_file_not_found"));
      }

      if (isTextContent(target)) {
        const result = await client.readWorkspaceFile(workspaceId, target.value);

        return { kind: "text", data: result.content, updatedAt: result.updatedAt ?? null };
      }

      const result = await client.downloadWorkspaceFile(workspaceId, target.value);

      return { kind: "binary", data: result.data, contentType: result.contentType, updatedAt: knownFileVersion(draftKey, target.updatedAt ?? null) };
    },
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  const [binaryObjectUrl, setBinaryObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!data || data.kind !== "binary") {
      setBinaryObjectUrl(null);

      return;
    }

    const fallbackType = target.preview === "pdf" ? "application/pdf" : "application/octet-stream";
    const url = URL.createObjectURL(new Blob([data.data], { type: data.contentType ?? fallbackType }));

    setBinaryObjectUrl(url);

    return () => URL.revokeObjectURL(url);
  }, [data, target.preview]);

  useEffect(() => {
    setEditing(false);
    setDraft("");
    setStructuredView(structuredKind ? "tree" : "code");
    lastSyncedRef.current = null;
    failedDraftRef.current = null;
  }, [structuredKind, target.id, workspaceId]);

  useEffect(() => {
    if (data?.kind === "text" && data.data !== lastSyncedRef.current) {
      lastSyncedRef.current = data.data;
      setDraft(data.data);
    }
  }, [data]);

  const { mutate, mutateAsync, isPending: isSaving } = useMutation({
    mutationFn: async (input: SaveArtifactInput) => {
      if (input.target.kind !== "file") {
        throw new Error(t("panel.error_non_file_save"));
      }

      if (input.kind === "text") {
        return client.writeWorkspaceFile(workspaceId, { path: input.target.value, content: input.data, baseUpdatedAt: input.baseUpdatedAt });
      }

      return client.writeWorkspaceBinaryFile(workspaceId, { path: input.target.value, data: input.data, baseUpdatedAt: input.baseUpdatedAt });
    },
    onSuccess: (result, input) => {
      const saved = input.target;
      if (input.kind === "binary") {
        rememberSavedVersion(spreadsheetDraftKey(workspaceId, saved.id), saved.updatedAt ?? null, result.updatedAt ?? null);
      }

      queryClient.setQueryData<ArtifactQueryState>(
        ["artifact-panel", workspaceId, saved.id, saved.updatedAt ?? null] as const,
        input.kind === "text"
          ? { kind: "text", data: input.data, updatedAt: result.updatedAt ?? null }
          : { kind: "binary", data: input.data, contentType: data?.kind === "binary" ? data.contentType : null, updatedAt: result.updatedAt ?? null },
      );

      if (input.kind === "text" && saved.id === target.id) {
        lastSyncedRef.current = input.data;
        failedDraftRef.current = null;
      }
    },
    onError: (cause, input) => {
      if (input.kind === "text" && input.target.id === target.id) {
        failedDraftRef.current = input.data;
      }

      toast.error(cause instanceof Error ? cause.message : t("panel.save_failed"));
    },
  });

  const downloadFile = async (path: string, name: string) => {
    const result = await client.downloadWorkspaceFile(workspaceId, path);
    const url = URL.createObjectURL(new Blob([result.data], { type: result.contentType ?? "application/octet-stream" }));
    const anchor = document.createElement("a");

    anchor.href = url;
    anchor.download = name;
    anchor.click();

    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openFileExternally = async (path: string) => {
    if (isRemoteWorkspace) {
      await downloadFile(path, path.split(/[/\\]/).pop() ?? path);

      return;
    }

    try {
      await openDesktopPath(absoluteWorkspacePath(workspaceRoot, path));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t("panel.open_failed"));
    }
  };

  const revealFile = async (path: string) => {
    if (isRemoteWorkspace) return;
    try {
      await revealDesktopItemInDir(absoluteWorkspacePath(workspaceRoot, path));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : t("panel.reveal_failed"));
    }
  };

  const download = async () => {
    if (target.kind === "url") {
      return;
    }

    await downloadFile(target.value, target.name);
  };

  const openExternal = async () => {
    if (target.kind === "url") {
      window.open(target.value, "_blank", "noopener,noreferrer");

      return;
    }

    await openFileExternally(target.value);
  };

  const revealExternal = async () => {
    if (target.kind !== "file") return;
    await revealFile(target.value);
  };

  const isTextEditing = data?.kind === "text" && (editing || isDirectTextEdit);
  const isEditingSurface = data?.kind === "text" && (editing || isDirectTextEdit || isDirectCodeEdit);
  const isDirty = data?.kind === "text" && draft !== data.data;
  const hasUnsavedChanges = isEditingSurface && isDirty;

  useEffect(() => {
    onUnsavedChange?.(hasUnsavedChanges);
    return () => onUnsavedChange?.(false);
  }, [hasUnsavedChanges, onUnsavedChange]);

  useEffect(() => {
    if (
      target.kind !== "file" ||
      data?.kind !== "text" ||
      !(editing || isDirectTextEdit || isDirectCodeEdit) ||
      isSaving ||
      draft === data.data ||
      draft === failedDraftRef.current
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      mutate({ kind: "text", data: draft, target, baseUpdatedAt: data.updatedAt });
    }, 600);

    return () => window.clearTimeout(timer);
  }, [draft, data, editing, isDirectTextEdit, isDirectCodeEdit, isSaving, target, mutate]);

  const saveSpreadsheetContent = async (payload: Data) => {
    if (target.kind !== "file") {
      return;
    }

    await mutateAsync({
      ...payload,
      target,
      baseUpdatedAt: data?.kind === payload.kind ? data.updatedAt : target.updatedAt ?? null,
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="shrink-0 border-b border-border bg-background mac:bg-background/80 mac:backdrop-blur-2xl mac:backdrop-saturate-150">
        <div className="flex h-10 items-center gap-2 pe-2 ps-2">
          <Tooltip>
            <TooltipTrigger
              render={(
                <Button variant="ghost" size="icon-sm" onClick={() => setTreeOpen((value) => !value)} aria-label={treeOpen ? t("panel.hide_workspace_files") : t("panel.show_workspace_files")}>
                  {treeOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                </Button>
              )}
            />
            <TooltipContent>{treeOpen ? t("panel.hide_workspace_files") : t("panel.show_workspace_files")}</TooltipContent>
          </Tooltip>
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            <h3 className="min-w-0 truncate text-sm font-medium text-foreground">
              {target.name}
            </h3>
            <span className="shrink-0 text-xs text-muted-foreground">
              {target.exists === false ? t("panel.missing") : isEditingSurface ? (isSaving || isDirty ? t("panel.saving") : t("panel.saved")) : ""}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {structuredKind && data?.kind === "text" ? (
              <div
                role="group"
                aria-label={t("tree.view_tree")}
                className="flex items-center rounded-full border border-border bg-background p-0.5"
              >
                <Button
                  type="button"
                  variant={structuredView === "tree" ? "secondary" : "ghost"}
                  size="sm"
                  className="h-7 rounded-full px-2 text-[11px]"
                  aria-pressed={structuredView === "tree"}
                  onClick={() => setStructuredView("tree")}
                >
                  {t("tree.view_tree")}
                </Button>
                <Button
                  type="button"
                  variant={structuredView === "code" ? "secondary" : "ghost"}
                  size="sm"
                  className="h-7 rounded-full px-2 text-[11px]"
                  aria-pressed={structuredView === "code"}
                  onClick={() => setStructuredView("code")}
                >
                  {t("tree.view_code")}
                </Button>
              </div>
            ) : null}
            {isTextContent(target) && data?.kind === "text" && !isDirectTextEdit && !isDirectCodeEdit ? (
              <Tooltip>
                <TooltipTrigger
                  render={(
                    <Button variant="ghost" size="sm" onClick={() => setEditing((value) => !value)}>{editing ? t("panel.done") : t("common.edit")}</Button>
                  )}
                />
                <TooltipContent>{editing ? t("panel.stop_editing") : t("panel.edit_artifact")}</TooltipContent>
              </Tooltip>
            ) : null}
            {target.kind === "file" || target.kind === "url" ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={(
                    <Button variant="ghost" size="icon-sm" aria-label={t("panel.artifact_actions")}>
                      <Ellipsis />
                    </Button>
                  )}
                />
                <DropdownMenuContent align="end">
                  {target.kind === "file" ? (
                    <DropdownMenuItem onClick={() => void download()}>
                      <Download /> {t("panel.download")}
                    </DropdownMenuItem>
                  ) : null}
                  {canUseDesktopFileActions ? (
                    <DropdownMenuItem onClick={() => void revealExternal()}>
                      <FolderOpen /> {t("panel.show_in_folder")}
                    </DropdownMenuItem>
                  ) : null}
                  {target.kind === "url" || canUseDesktopFileActions ? (
                    <DropdownMenuItem onClick={() => void openExternal()}>
                      <ExternalLink /> {t("panel.open_externally")}
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <Tooltip>
              <TooltipTrigger
                render={(
                  <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t("panel.close_artifact")}>
                    <X />
                  </Button>
                )}
              />
              <TooltipContent>{t("panel.close_artifact")}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
      <div ref={treeLayoutRef} className="flex min-h-0 flex-1 overflow-hidden">
        {treeOpen ? (
          <>
            <Suspense fallback={<div className="shrink-0 border-r border-border bg-muted/20" style={{ width: treeWidth }} />}>
              <WorkspaceFileTree
                client={client}
                workspaceId={workspaceId}
                sessionId={sessionId}
                workspaceName={workspaceName}
                selectedPath={target.value}
                onOpenFile={openWorkspaceFile}
                fileActions={[
                  { id: "download", label: t("panel.download"), run: (entry) => void downloadFile(entry.path, entry.path.split(/[/\\]/).pop() ?? entry.path) },
                  ...(canUseDesktopWorkspaceActions
                    ? [
                      { id: "reveal", label: t("panel.show_in_folder"), run: (entry: OpenworkWorkspaceCatalogEntry) => void revealFile(entry.path) },
                      { id: "open-external", label: t("panel.open_externally"), run: (entry: OpenworkWorkspaceCatalogEntry) => void openFileExternally(entry.path) },
                    ]
                    : []),
                ]}
                flipAllMenusLeft
                className="border-r-0"
                style={{ width: treeWidth }}
              />
            </Suspense>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("panel.resize_workspace_files")}
              aria-valuemin={WORKSPACE_TREE_MIN_WIDTH}
              aria-valuemax={WORKSPACE_TREE_MAX_WIDTH}
              aria-valuenow={treeWidth}
              tabIndex={0}
              title={t("panel.resize_workspace_files")}
              onPointerDown={startTreeResize}
              onDoubleClick={() => setTreeWidthWithinLayout(WORKSPACE_TREE_DEFAULT_WIDTH)}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  adjustTreeWidth(-16);
                } else if (event.key === "ArrowRight") {
                  event.preventDefault();
                  adjustTreeWidth(16);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  setTreeWidthWithinLayout(WORKSPACE_TREE_MIN_WIDTH);
                } else if (event.key === "End") {
                  event.preventDefault();
                  setTreeWidthWithinLayout(WORKSPACE_TREE_MAX_WIDTH);
                }
              }}
              className={cn(
                "relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-border outline-none after:absolute after:inset-y-0 after:-inset-x-1 after:content-[''] hover:bg-primary/50 focus-visible:bg-primary",
                treeResizing && "bg-primary",
              )}
            />
          </>
        ) : null}
        <div className="min-w-0 flex-1 overflow-hidden">
          {isLoading || (data?.kind === "binary" && !binaryObjectUrl) ? (
          <PreviewLoading />
        ) : isError ? (
          <PreviewError message={error instanceof Error ? error.message : t("panel.load_failed") } />
        ) : data?.kind === "text" && (editing || isDirectTextEdit) ? (
          <TextEditor value={draft} language={target.preview === "markdown" ? "markdown" : "text"} onChange={setDraft} />
        ) : target.preview === "markdown" && data?.kind === "text" ? (
          <MarkdownPreview content={data.data} diagramSource={diagramSource} />
        ) : target.preview === "code" && data?.kind === "text" && structuredKind && structuredView === "tree" ? (
          <StructuredDataTree
            content={lastSyncedRef.current !== null ? draft : data.data}
            kind={structuredKind}
            onShowCode={() => setStructuredView("code")}
          />
        ) : target.preview === "code" && data?.kind === "text" ? (
          <Suspense fallback={<PreviewLoading />}>
            <ArtifactCodeView
              name={target.name}
              path={target.value}
              content={data.data}
              editable={isDirectCodeEdit}
              onChange={setDraft}
            />
          </Suspense>
        ) : target.preview === "sheet" ? (
          <SheetEditor
            key={draftKey}
            draftKey={draftKey}
            name={target.name}
            content={data ?? { kind: "binary", data: new ArrayBuffer(0) }}
            saving={isSaving}
            onSave={saveSpreadsheetContent}
          />
        ) : target.preview === "html" && data?.kind === "text" ? (
          <HTMLPreview type="text" title={target.name} content={data.data} />
        ) : target.preview === "image" && data?.kind === "binary" && binaryObjectUrl ? (
          <ImagePreview src={binaryObjectUrl} alt={target.name} />
        ) : target.preview === "pdf" && data?.kind === "binary" && binaryObjectUrl ? (
          <PdfPreview url={binaryObjectUrl} title={target.name} />
        ) : officeKind && data?.kind === "binary" ? (
          <Suspense fallback={<PreviewLoading />}>
            <OfficePreview kind={officeKind} title={target.name} data={data.data} />
          </Suspense>
        ) : data?.kind === "binary" && binaryObjectUrl && target.preview === "html" ? (
          <HTMLPreview type="binary" title={target.name} url={binaryObjectUrl} />
        ) : data?.kind === "text" ? (
          <PlainText content={data.data} />
        ) : (
          <PreviewUnavailable />
          )}
        </div>
      </div>
    </div>
  );
}

interface TextEditorProps extends React.ComponentProps<typeof ArtifactTextEditor> {
  value: string;
  language: "markdown" | "text";
  onChange: (value: string) => void;
}

function TextEditor({ value, language, onChange, ...props }: TextEditorProps) {
  return (
    <Suspense fallback={<PreviewLoading />}>
      <ArtifactTextEditor value={value} language={language} onChange={onChange} {...props} />
    </Suspense>
  );
}

interface SheetEditorProps extends React.ComponentProps<typeof ArtifactSpreadsheetEditor> {
  
}

function SheetEditor({ className, ...props }: SheetEditorProps) {
  return (
    <Suspense fallback={<PreviewLoading />}>
      <ArtifactSpreadsheetEditor
        className={className}
        {...props}
      />
    </Suspense>
  );
}
