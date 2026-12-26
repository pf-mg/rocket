/** @jsxImportSource react */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { openDesktopUrl } from "@/app/lib/desktop";
import { isElectronRuntime } from "@/app/lib/runtime-env";
import { saveTextFile } from "@/app/lib/save-text-file";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useOpenTargets } from "@/lib/target-provider";
import { useOpenArtifactPath } from "@/lib/artifacts";
import { decodeLinkPath, openTargetFromLocalFilePath, type OpenTarget } from "@/react-app/domains/session/artifacts/open-target";

import { codeExportFileName, extensionForLanguage } from "./code-block-save";
import { applyTextHighlights } from "./text-highlights";
import { csvExportFileName, tableToCsv } from "./table-export";
import {
  createStreamingMarkdownRenderer,
  hasFencedCodeBlock,
  renderHighlightedMarkdownHtml,
  renderMarkdownHtml,
  setCodeCopyButtonState,
  setCodeWrapButtonState,
  syncMarkdownImagePreviews,
  type MarkdownBlockHtml,
} from "./markdown-primitive";
import { LinkActionMenu } from "./link-action-menu";
import { LinkOpenMenu } from "./link-open-menu";
import { useDiagramEnhancer } from "./mermaid";
import { useSelectionStableValue } from "./selection-stability";
import { useDiagramArtifactSaver } from "./use-mermaid-artifact-saver";

export { renderHighlightedMarkdownHtml, renderMarkdownHtml } from "./markdown-primitive";

const WORKSPACES_PREFIX_PATTERN = /^workspaces\/[^/]+\//i;
const WORKSPACE_ID_PREFIX_PATTERN = /^workspace\/(?:ws_[^/]+|\d+|[0-9a-f-]{6,})\//i;
const CODE_COPY_RESET_DELAY_MS = 2000;
const URL_MENU_OPEN_DELAY_MS = 300;
const URL_MENU_CLOSE_DELAY_MS = 650;

function localPathFromHref(href: string) {
  const trimmed = href.trim();

  if (!trimmed || trimmed.startsWith("#") || /^(?:https?|mailto):/i.test(trimmed)) {
    return "";
  }

  if (/^file:/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = decodeURIComponent(parsed.hostname);
      const pathname = decodeURIComponent(parsed.pathname);
      const localPath = /^\/[A-Za-z]:\//.test(pathname) ? pathname.slice(1) : pathname;

      if (host && host !== "localhost") {
        return `//${host}${localPath.startsWith("/") ? localPath : `/${localPath}`}`;
      }

      return localPath;
    } catch {
      return "";
    }
  }

  return decodeLinkPath(trimmed.split(/[?#]/)[0] ?? trimmed);
}

function normalizeFilePathForMatch(path: string) {
  return path
    .trim()
    .replace(/[\\]+/g, "/")
    .replace(/^\.\//, "")
    .replace(WORKSPACES_PREFIX_PATTERN, "")
    .replace(WORKSPACE_ID_PREFIX_PATTERN, "")
    .replace(/[/]+$/, "")
    .toLowerCase();
}

function filePathMatchesTarget(path: string, targetValue: string) {
  const normalizedPath = normalizeFilePathForMatch(path);
  const normalizedTarget = normalizeFilePathForMatch(targetValue);

  return normalizedPath === normalizedTarget || normalizedPath.endsWith(`/${normalizedTarget}`);
}

function webUrlFromHref(href: string) {
  const trimmed = href.trim();

  if (!/^https?:\/\//i.test(trimmed)) {
    return "";
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? trimmed : "";
  } catch {
    return "";
  }
}

function openTargetForHref(href: string, openTargets: OpenTarget[]) {
  const path = localPathFromHref(href);

  if (!path) {
    return null;
  }

  return openTargets.find((target) => target.kind === "file" && filePathMatchesTarget(path, target.value)) ?? null;
}

/**
 * A markdown link may point at a workspace file that never showed up in the
 * open-target list (an agent-authored report, for example). Those links must
 * not fall through to the browser default: inside the app window that means
 * navigating — or spawning a second window — at a path the server answers with
 * the app itself, so the user sees another instance instead of the file.
 */
function localFilePathFromHref(href: string) {
  const trimmed = href.trim();

  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) {
    return "";
  }

  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)?.[1]?.toLowerCase();
  const windowsDrivePath = /^[a-z]:[\\/]/i.test(trimmed);

  if (scheme && scheme !== "file" && !(windowsDrivePath && scheme.length === 1)) {
    return "";
  }

  const path = localPathFromHref(trimmed);

  if (!path || !/\.[a-z][a-z0-9]{0,9}$/i.test(path)) {
    return "";
  }

  return path;
}

type MarkdownBlockInnerProps = {
  className?: string;
  text: string;
  streaming?: boolean;
  highlightQuery?: string;
} & Omit<
  React.ComponentProps<"div">,
  "ref" | "className" | "children" | "dangerouslySetInnerHTML"
>;

/**
 * A streaming answer renders one payload per top-level block so a new token
 * only re-parses and repaints the block it lands in; a settled answer renders
 * the whole document at once, exactly as history does.
 */
type RenderedMarkdown =
  | { kind: "document"; html: string }
  | { kind: "blocks"; blocks: MarkdownBlockHtml[] };

function MarkdownBlockInner({
  className,
  text,
  streaming,
  highlightQuery,
  ...props
}: MarkdownBlockInnerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const codeCopyResetTimers = useRef(new Map<HTMLButtonElement, number>());
  const codeWrapStates = useRef(new Map<number, boolean>());
  const { openTargets, onOpenTarget } = useOpenTargets();
  const openArtifactPath = useOpenArtifactPath();
  const [linkMenu, setLinkMenu] = useState<{ target: OpenTarget; rect: DOMRect } | null>(null);
  const [urlMenu, setUrlMenu] = useState<{ url: string; rect: DOMRect } | null>(null);
  const urlMenuRef = useRef<{ url: string; rect: DOMRect } | null>(null);
  const urlMenuOpenTimerRef = useRef<number | null>(null);
  const urlMenuCloseTimerRef = useRef<number | null>(null);
  const [imagePreview, setImagePreview] = useState<{ src: string; alt: string } | null>(null);
  const saveDiagramArtifact = useDiagramArtifactSaver();
  const [streamingRenderer] = useState(() => createStreamingMarkdownRenderer("chat"));
  const streamedBlocks = useMemo(
    () => (streaming ? streamingRenderer.render(text) : null),
    [streaming, streamingRenderer, text],
  );
  useEffect(() => {
    if (!streaming) streamingRenderer.reset();
  }, [streaming, streamingRenderer]);
  const syncHtml = useMemo(
    () => (streamedBlocks ? "" : renderMarkdownHtml(text)),
    [streamedBlocks, text],
  );
  const [highlightedHtml, setHighlightedHtml] = useState<{ text: string; html: string } | null>(null);

  const handleCodeBlockCopy = useCallback(async (button: HTMLButtonElement, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      return;
    }

    const previousTimer = codeCopyResetTimers.current.get(button);
    if (previousTimer !== undefined) {
      window.clearTimeout(previousTimer);
    }

    setCodeCopyButtonState(button, true);

    const resetTimer = window.setTimeout(() => {
      setCodeCopyButtonState(button, false);
      codeCopyResetTimers.current.delete(button);
    }, CODE_COPY_RESET_DELAY_MS);
    codeCopyResetTimers.current.set(button, resetTimer);
  }, []);

  const handleCodeBlockSave = useCallback(async (codeBlock: Element | null) => {
    const code = codeBlock?.querySelector("code")?.textContent ?? "";
    if (!code.trim()) return;

    const language = codeBlock?.getAttribute("data-openwork-code-language")
      ?? codeBlock?.querySelector("code[class*='language-']")?.className.match(/language-([\w-]+)/)?.[1]
      ?? "text";
    const extension = extensionForLanguage(language);

    try {
      const saved = await saveTextFile({
        filename: codeExportFileName(language),
        content: code,
        mimeType: "text/plain;charset=utf-8",
        title: t("chat.save_code"),
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      });
      if (saved) toast.success(t("chat.saved_code"));
    } catch {
      toast.error(t("chat.export_failed"));
    }
  }, []);

  const handleTableCsv = useCallback(async (button: HTMLButtonElement) => {
    const table = button.closest("[data-openwork-table-wrap]")?.querySelector("table");
    if (!(table instanceof HTMLTableElement)) return;

    const csv = tableToCsv(table);
    if (!csv.trim()) return;

    if (button.hasAttribute("data-openwork-table-copy")) {
      try {
        await navigator.clipboard.writeText(csv);
        const label = button.querySelector("[data-openwork-table-copy-label]");
        if (label) {
          const previous = label.textContent;
          label.textContent = t("table.copied_csv");
          window.setTimeout(() => {
            if (label.isConnected) label.textContent = previous;
          }, 2000);
        }
      } catch {
        // Ignore clipboard failures.
      }
      return;
    }

    try {
      const saved = await saveTextFile({
        filename: csvExportFileName(),
        content: `\ufeff${csv}\r\n`,
        mimeType: "text/csv;charset=utf-8",
        title: t("table.download_csv"),
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (saved) toast.success(t("chat.export_saved"));
    } catch {
      toast.error(t("chat.export_failed"));
    }
  }, []);

  const syncCodeWrapStates = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;

    for (const [index, codeBlock] of root.querySelectorAll("[data-openwork-code-block]").entries()) {
      const button = codeBlock.querySelector("[data-openwork-code-wrap]");
      if (button instanceof HTMLButtonElement) {
        setCodeWrapButtonState(button, codeWrapStates.current.get(index) ?? false);
      }
    }
  }, []);

  useEffect(() => {
    codeWrapStates.current.clear();
  }, [text]);

  useEffect(() => {
    const timers = codeCopyResetTimers.current;

    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (streaming || !hasFencedCodeBlock(text)) {
      setHighlightedHtml(null);
      return;
    }

    let cancelled = false;
    void renderHighlightedMarkdownHtml(text).then((html) => {
      if (!cancelled && html.trim()) {
        setHighlightedHtml({ text, html });
      }
    }).catch(() => {
      if (!cancelled) {
        setHighlightedHtml(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [streaming, text]);

  const candidate = useMemo<RenderedMarkdown>(() => {
    if (!streaming && highlightedHtml?.text === text) return { kind: "document", html: highlightedHtml.html };
    if (streamedBlocks) return { kind: "blocks", blocks: streamedBlocks };
    return { kind: "document", html: syncHtml };
  }, [highlightedHtml, streamedBlocks, streaming, syncHtml, text]);
  const rendered = useSelectionStableValue(rootRef, candidate);
  // Keep the innerHTML prop referentially stable too: a fresh wrapper object
  // can make an unrelated React render replace selected text nodes even when
  // the HTML string itself is unchanged.
  const stableInnerHtml = useMemo(
    () => ({ __html: rendered.kind === "document" ? rendered.html : "" }),
    [rendered],
  );
  const isEmpty = rendered.kind === "document"
    ? !rendered.html
    : rendered.blocks.every((block) => !block.__html);
  useDiagramEnhancer(rootRef, rendered, !streaming, saveDiagramArtifact);

  const updateUrlMenu = useCallback((next: { url: string; rect: DOMRect } | null) => {
    urlMenuRef.current = next;
    setUrlMenu(next);
  }, []);

  const clearUrlMenuOpenTimer = useCallback(() => {
    if (urlMenuOpenTimerRef.current !== null) {
      window.clearTimeout(urlMenuOpenTimerRef.current);
      urlMenuOpenTimerRef.current = null;
    }
  }, []);

  const clearUrlMenuCloseTimer = useCallback(() => {
    if (urlMenuCloseTimerRef.current !== null) {
      window.clearTimeout(urlMenuCloseTimerRef.current);
      urlMenuCloseTimerRef.current = null;
    }
  }, []);

  const closeUrlMenu = useCallback(() => {
    clearUrlMenuOpenTimer();
    clearUrlMenuCloseTimer();
    updateUrlMenu(null);
  }, [clearUrlMenuCloseTimer, clearUrlMenuOpenTimer, updateUrlMenu]);

  const scheduleUrlMenuClose = useCallback(() => {
    clearUrlMenuCloseTimer();
    urlMenuCloseTimerRef.current = window.setTimeout(() => {
      urlMenuCloseTimerRef.current = null;
      updateUrlMenu(null);
    }, URL_MENU_CLOSE_DELAY_MS);
  }, [clearUrlMenuCloseTimer, updateUrlMenu]);

  const handleUrlMenuHoverChange = useCallback((hovering: boolean) => {
    if (hovering) {
      clearUrlMenuCloseTimer();
    } else {
      scheduleUrlMenuClose();
    }
  }, [clearUrlMenuCloseTimer, scheduleUrlMenuClose]);

  useEffect(() => () => {
    if (urlMenuOpenTimerRef.current !== null) {
      window.clearTimeout(urlMenuOpenTimerRef.current);
    }
    if (urlMenuCloseTimerRef.current !== null) {
      window.clearTimeout(urlMenuCloseTimerRef.current);
    }
  }, []);

  const handleOpenUrlInRocket = useCallback((url: string) => {
    closeUrlMenu();
    const target: OpenTarget = {
      id: `url:${url}`,
      kind: "url",
      value: url,
      name: url,
      preview: "browser",
      confidence: 100,
      reason: "link in message",
    };

    if (onOpenTarget) {
      onOpenTarget(target);
      return;
    }

    void window.__OPENWORK_ELECTRON__?.browser?.openUrl?.(url, "builtin");
  }, [closeUrlMenu, onOpenTarget]);

  const handleOpenUrlInBrowser = useCallback(async (url: string) => {
    closeUrlMenu();

    try {
      await openDesktopUrl(url);
    } catch {
      toast.error(t("chat.open_link_failed"));
    }
  }, [closeUrlMenu]);

  useEffect(() => {
    const root = rootRef.current;

    if (!root) {
      return;
    }

    queueMicrotask(() => {
      if (!rootRef.current || rootRef.current !== root) {
        return;
      }

      applyTextHighlights(root, highlightQuery ?? "");
      syncCodeWrapStates();
    });
  }, [highlightQuery, rendered]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const sync = () => syncMarkdownImagePreviews(root);

    sync();

    const handleLoad = (event: Event) => {
      if (event.target instanceof HTMLImageElement) sync();
    };

    const handleClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;

      const tableButton = event.target.closest("[data-openwork-table-copy], [data-openwork-table-download]");
      if (tableButton instanceof HTMLButtonElement) {
        event.preventDefault();
        event.stopPropagation();
        void handleTableCsv(tableButton);
        return;
      }

      const saveButton = event.target.closest("[data-openwork-code-save]");
      if (saveButton instanceof HTMLButtonElement) {
        event.preventDefault();
        event.stopPropagation();

        const codeBlock = saveButton.closest("[data-openwork-code-block]");
        void handleCodeBlockSave(codeBlock);
        return;
      }

      const copyButton = event.target.closest("[data-openwork-code-copy]");
      if (copyButton instanceof HTMLButtonElement) {
        event.preventDefault();
        event.stopPropagation();

        const codeBlock = copyButton.closest("[data-openwork-code-block]");
        const code = codeBlock?.querySelector("code");
        void handleCodeBlockCopy(copyButton, code?.textContent ?? "");
        return;
      }

      const inlineCodePath = event.target.closest("[data-openwork-inline-code-path]");
      if (inlineCodePath instanceof HTMLElement) {
        event.preventDefault();
        event.stopPropagation();
        openArtifactPath(inlineCodePath.dataset.openworkInlineCodePath ?? "");
        return;
      }

      const wrapButton = event.target.closest("[data-openwork-code-wrap]");
      if (wrapButton instanceof HTMLButtonElement) {
        event.preventDefault();
        event.stopPropagation();

        const codeBlock = wrapButton.closest("[data-openwork-code-block]");
        const codeBlocks = Array.from(root.querySelectorAll("[data-openwork-code-block]"));
        const index = codeBlock ? codeBlocks.indexOf(codeBlock) : -1;
        if (index >= 0) {
          const wrapped = !(codeWrapStates.current.get(index) ?? false);
          codeWrapStates.current.set(index, wrapped);
          setCodeWrapButtonState(wrapButton, wrapped);
        }
        return;
      }

      const chevron = event.target.closest("[data-openwork-link-chevron]");
      if (chevron instanceof HTMLElement) {
        event.preventDefault();
        event.stopPropagation();
        const href = chevron.dataset.openworkLinkChevron ?? "";
        const target = openTargetForHref(href, openTargets)
          ?? openTargetFromLocalFilePath(localFilePathFromHref(href), "file link in message");
        if (target) {
          setLinkMenu({ target, rect: chevron.getBoundingClientRect() });
        }
        return;
      }

      const link = event.target.closest("a[data-openwork-link-href], a[href]");
      if (link instanceof HTMLAnchorElement) {
        const href = link.dataset.openworkLinkHref ?? link.getAttribute("href") ?? "";
        const target = openTargetForHref(href, openTargets);

        if (target && onOpenTarget) {
          event.preventDefault();
          onOpenTarget(target);
          return;
        }

        const filePath = localFilePathFromHref(href);
        if (filePath) {
          event.preventDefault();
          event.stopPropagation();
          openArtifactPath(filePath);
          return;
        }

        const webUrl = webUrlFromHref(href);
        if (webUrl && isElectronRuntime()) {
          event.preventDefault();
          event.stopPropagation();
          clearUrlMenuOpenTimer();
          clearUrlMenuCloseTimer();
          updateUrlMenu({ url: webUrl, rect: link.getBoundingClientRect() });
          return;
        }
      }

      const preview = event.target.closest("[data-openwork-image-preview]");
      if (!(preview instanceof HTMLElement)) return;

      event.preventDefault();
      event.stopPropagation();
      const image = preview.querySelector("img");
      if (!(image instanceof HTMLImageElement) || !image.src) return;
      setImagePreview({ src: image.src, alt: image.alt || "Image" });
    };

    const handleMouseOver = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !isElectronRuntime()) return;
      const link = event.target.closest("a[data-openwork-link-href], a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;

      const href = link.dataset.openworkLinkHref ?? link.getAttribute("href") ?? "";
      const webUrl = webUrlFromHref(href);
      if (!webUrl) return;

      clearUrlMenuCloseTimer();
      if (urlMenuRef.current?.url === webUrl) return;

      clearUrlMenuOpenTimer();
      urlMenuOpenTimerRef.current = window.setTimeout(() => {
        urlMenuOpenTimerRef.current = null;
        if (!link.isConnected) return;
        updateUrlMenu({ url: webUrl, rect: link.getBoundingClientRect() });
      }, URL_MENU_OPEN_DELAY_MS);
    };

    const handleMouseOut = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a[data-openwork-link-href], a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;

      const related = event.relatedTarget;
      if (related instanceof Node && link.contains(related)) return;

      clearUrlMenuOpenTimer();
      if (urlMenuRef.current) {
        scheduleUrlMenuClose();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (!(event.target instanceof HTMLElement) || !event.target.matches("[data-openwork-inline-code-path]")) return;

      event.preventDefault();
      event.stopPropagation();
      openArtifactPath(event.target.dataset.openworkInlineCodePath ?? "");
    };

    root.addEventListener("load", handleLoad, true);
    root.addEventListener("click", handleClick);
    root.addEventListener("mouseover", handleMouseOver);
    root.addEventListener("mouseout", handleMouseOut);
    root.addEventListener("keydown", handleKeyDown);

    if (globalThis.ResizeObserver === undefined) {
      return () => {
        root.removeEventListener("load", handleLoad, true);
        root.removeEventListener("click", handleClick);
        root.removeEventListener("mouseover", handleMouseOver);
        root.removeEventListener("mouseout", handleMouseOut);
        root.removeEventListener("keydown", handleKeyDown);
      };
    }

    const observer = new ResizeObserver(sync);
    observer.observe(root);

    return () => {
      observer.disconnect();
      root.removeEventListener("load", handleLoad, true);
      root.removeEventListener("click", handleClick);
      root.removeEventListener("mouseover", handleMouseOver);
      root.removeEventListener("mouseout", handleMouseOut);
      root.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    clearUrlMenuCloseTimer,
    clearUrlMenuOpenTimer,
    handleCodeBlockCopy,
    handleCodeBlockSave,
    handleTableCsv,
    onOpenTarget,
    openArtifactPath,
    openTargets,
    rendered,
    scheduleUrlMenuClose,
    updateUrlMenu,
  ]);

  if (isEmpty) {
    return null;
  }

  const rootClassName = cn("markdown-content max-w-none select-text text-foreground", className);

  return (
    <>
      {rendered.kind === "blocks" ? (
        // Keyed by kind so the switch to the settled document remounts the root
        // instead of mixing children with dangerouslySetInnerHTML.
        <div key="blocks" ref={rootRef} className={rootClassName} {...props}>
          {rendered.blocks.map((block, index) => (
            block.__html ? <div key={index} dangerouslySetInnerHTML={block} /> : null
          ))}
        </div>
      ) : (
        <div
          key="document"
          ref={rootRef}
          className={rootClassName}
          dangerouslySetInnerHTML={stableInnerHtml}
          {...props}
        />
      )}
      {linkMenu && onOpenTarget ? (
        <LinkActionMenu
          target={linkMenu.target}
          anchorRect={linkMenu.rect}
          onOpenTarget={onOpenTarget}
          onClose={() => setLinkMenu(null)}
        />
      ) : null}
      {urlMenu ? (
        <LinkOpenMenu
          url={urlMenu.url}
          anchorRect={urlMenu.rect}
          canOpenInRocket={Boolean(onOpenTarget) || Boolean(window.__OPENWORK_ELECTRON__?.browser)}
          onOpenInRocket={() => handleOpenUrlInRocket(urlMenu.url)}
          onOpenInBrowser={() => void handleOpenUrlInBrowser(urlMenu.url)}
          onHoverChange={handleUrlMenuHoverChange}
          onClose={closeUrlMenu}
        />
      ) : null}
      <Dialog
        open={imagePreview !== null}
        onOpenChange={(open) => {
          if (!open) setImagePreview(null);
        }}
      >
        <DialogContent className="max-h-[95vh] w-auto max-w-[95vw] overflow-hidden border-none bg-transparent p-0 shadow-none ring-0 lg:w-max lg:max-w-[95vw]">
          <DialogTitle className="sr-only">{imagePreview?.alt ?? "Image"}</DialogTitle>
          {imagePreview ? (
            <img
              src={imagePreview.src}
              alt={imagePreview.alt}
              className="max-h-[92vh] w-auto max-w-full rounded-xl object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Memoize so a message block that has already been rendered — the usual
 * case for every assistant bubble above the currently-streaming one —
 * doesn't re-parse its markdown on every token. Only re-renders when its
 * own text / streaming / highlightQuery props change.
 */
export const MarkdownBlock = memo(MarkdownBlockInner);
MarkdownBlock.displayName = "MarkdownBlock";
