/** @jsxImportSource react */
import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PDFiumDocument, PDFiumLibrary } from "@hyzyla/pdfium";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

const PDF_POINT_TO_CSS_PX = 96 / 72;
const DEFAULT_PAGE_SIZE = { width: 595, height: 842 };
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;
const ZOOM_FACTOR = 1.25;
const PAGE_PADDING_X = 12;
const PAGE_PADDING_Y = 12;
const PAGE_GAP = 12;
const MAX_BITMAP_EDGE = 4096;
const VISIBILITY_MARGIN = "800px 0px";

type PageSize = { width: number; height: number };

let libraryPromise: Promise<PDFiumLibrary> | null = null;

function loadPdfiumLibrary() {
  if (!libraryPromise) {
    libraryPromise = import("@hyzyla/pdfium/browser/base64")
      .then(({ PDFiumLibrary }) => {
        const init = PDFiumLibrary.init as (options?: { disableBase64Warning?: boolean }) => Promise<PDFiumLibrary>;
        return init({ disableBase64Warning: true });
      })
      .catch((cause: unknown) => {
        libraryPromise = null;
        throw cause;
      });
  }
  return libraryPromise;
}

// PDFium runs on a single wasm heap, so page work is serialized across all
// mounted PDF previews.
let renderQueue: Promise<unknown> = Promise.resolve();

function enqueuePdfWork<T>(task: () => Promise<T>): Promise<T> {
  const run = renderQueue.then(task, task);
  renderQueue = run.then(() => undefined, () => undefined);
  return run;
}

function enqueueDocumentDestroy(document: PDFiumDocument) {
  const destroy = () => {
    try {
      document.destroy();
    } catch {
      // The document may already be unloaded if loading was cancelled.
    }
  };
  renderQueue = renderQueue.then(destroy, destroy);
}

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function formatErrorMessage(cause: unknown) {
  return cause instanceof Error && cause.message.trim()
    ? cause.message
    : t("panel.pdf_preview_failed");
}

type PdfPageViewProps = {
  document: PDFiumDocument;
  pageIndex: number;
  pageCount: number;
  pageSize: PageSize;
  cssWidth: number;
  cssHeight: number;
  devicePixelRatio: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  registerPage: (index: number, element: HTMLDivElement | null) => void;
  onPageSize: (index: number, size: PageSize) => void;
};

function PdfPageView({
  document,
  pageIndex,
  pageCount,
  pageSize,
  cssWidth,
  cssHeight,
  devicePixelRatio,
  scrollRef,
  registerPage,
  onPageSize,
}: PdfPageViewProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const generationRef = useRef(0);
  const [inView, setInView] = useState(false);
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    const element = wrapperRef.current;
    const root = scrollRef.current;
    if (!element || !root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting);
      },
      { root, rootMargin: VISIBILITY_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRef]);

  useEffect(() => {
    if (inView) return;
    generationRef.current += 1;
    setRenderError(false);
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }, [inView]);

  const renderScale = useMemo(() => {
    const targetPixelWidth = cssWidth * devicePixelRatio;
    const resolutionScale = targetPixelWidth / Math.max(pageSize.width, 1);
    const edgeCapScale = MAX_BITMAP_EDGE / Math.max(pageSize.width, pageSize.height, 1);
    return Math.max(0.05, Math.min(resolutionScale, edgeCapScale));
  }, [cssWidth, devicePixelRatio, pageSize.height, pageSize.width]);

  useEffect(() => {
    if (!inView) return;
    const generation = ++generationRef.current;
    let cancelled = false;
    setRenderError(false);

    void enqueuePdfWork(async () => {
      if (cancelled || generationRef.current !== generation) return;
      const page = document.getPage(pageIndex);
      const rendered = await page.render({
        scale: renderScale,
        colorSpace: "BGRA",
        render: "bitmap",
        transparent: false,
      });
      if (cancelled || generationRef.current !== generation) return;

      if (rendered.originalWidth > 0 && rendered.originalHeight > 0) {
        onPageSize(pageIndex, {
          width: rendered.originalWidth,
          height: rendered.originalHeight,
        });
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const pixels = rendered.data;
      if (!(pixels instanceof Uint8Array)) return;
      const clamped = new Uint8ClampedArray(pixels.byteLength);
      clamped.set(pixels);
      const imageData = new ImageData(clamped, rendered.width, rendered.height);
      canvas.width = rendered.width;
      canvas.height = rendered.height;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.putImageData(imageData, 0, 0);
    }).catch((cause: unknown) => {
      if (!cancelled) {
        setRenderError(true);
        console.error("[pdf] failed to render page", pageIndex + 1, cause);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [document, inView, onPageSize, pageIndex, renderScale]);

  return (
    <div
      ref={(element) => {
        wrapperRef.current = element;
        registerPage(pageIndex, element);
      }}
      data-pdf-page={pageIndex + 1}
      aria-label={t("panel.pdf_page_number", { page: pageIndex + 1, total: pageCount })}
      className="relative shrink-0 overflow-hidden bg-white shadow-[0_1px_4px_rgba(0,0,0,0.18)]"
      style={{ width: cssWidth, height: cssHeight }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      {renderError ? (
        <div className="absolute inset-0 flex items-center justify-center bg-white p-4 text-center text-xs text-muted-foreground">
          {t("panel.pdf_page_error")}
        </div>
      ) : null}
    </div>
  );
}

interface PdfPreviewProps {
  url: string;
  title: string;
  className?: string;
}

export function PdfPreview({ url, title, className }: PdfPreviewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageElementsRef = useRef<Array<HTMLDivElement | null>>([]);
  const scrollFrameRef = useRef<number | null>(null);

  const [pdfDocument, setPdfDocument] = useState<PDFiumDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [baseSize, setBaseSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const [pageSizes, setPageSizes] = useState<Record<number, PageSize>>({});
  const [viewportWidth, setViewportWidth] = useState(0);
  const [devicePixelRatio, setDevicePixelRatio] = useState(1);
  const [fitWidth, setFitWidth] = useState(true);
  const [manualZoom, setManualZoom] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");

  useEffect(() => {
    let cancelled = false;
    let loaded: PDFiumDocument | null = null;
    const controller = new AbortController();

    setLoading(true);
    setLoadError(null);
    setPdfDocument(null);
    setPageCount(0);
    setBaseSize(DEFAULT_PAGE_SIZE);
    setPageSizes({});
    setCurrentPage(1);
    setPageInput("1");
    setFitWidth(true);

    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(t("panel.pdf_preview_failed"));
        const bytes = new Uint8Array(await response.arrayBuffer());
        const library = await loadPdfiumLibrary();
        if (cancelled) return;
        loaded = await library.loadDocument(bytes);
        if (cancelled) {
          enqueueDocumentDestroy(loaded);
          loaded = null;
          return;
        }
        const count = loaded.getPageCount();
        if (count <= 0) throw new Error(t("panel.pdf_preview_failed"));
        setPdfDocument(loaded);
        setPageCount(count);
        setLoading(false);
      } catch (cause) {
        if (cancelled) return;
        setLoadError(formatErrorMessage(cause));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (loaded) {
        enqueueDocumentDestroy(loaded);
        loaded = null;
      }
    };
  }, [url]);

  useEffect(() => {
    setDevicePixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const updateWidth = () => setViewportWidth(element.clientWidth);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, [pdfDocument]);

  const fitZoom = viewportWidth > 0
    ? clampZoom((viewportWidth - PAGE_PADDING_X * 2) / (baseSize.width * PDF_POINT_TO_CSS_PX))
    : 1;
  const effectiveZoom = fitWidth ? fitZoom : manualZoom;

  const registerPage = useCallback((index: number, element: HTMLDivElement | null) => {
    pageElementsRef.current[index] = element;
  }, []);

  const onPageSize = useCallback((index: number, size: PageSize) => {
    if (index === 0) {
      setBaseSize((previous) => (
        previous.width === size.width && previous.height === size.height ? previous : size
      ));
    }
    setPageSizes((previous) => {
      const current = previous[index];
      if (current && current.width === size.width && current.height === size.height) return previous;
      return { ...previous, [index]: size };
    });
  }, []);

  const syncCurrentPageFromScroll = useCallback(() => {
    const scrollElement = scrollRef.current;
    if (!scrollElement || pageCount === 0) return;
    const containerTop = scrollElement.getBoundingClientRect().top;
    let active = 1;
    for (let index = 0; index < pageCount; index += 1) {
      const element = pageElementsRef.current[index];
      if (!element) continue;
      const rect = element.getBoundingClientRect();
      if (rect.bottom > containerTop + 24) {
        active = index + 1;
        break;
      }
    }
    setCurrentPage((previous) => (previous === active ? previous : active));
  }, [pageCount]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const handleScroll = () => {
      if (scrollFrameRef.current !== null) return;
      scrollFrameRef.current = window.requestAnimationFrame(() => {
        scrollFrameRef.current = null;
        syncCurrentPageFromScroll();
      });
    };
    element.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      element.removeEventListener("scroll", handleScroll);
      if (scrollFrameRef.current !== null) {
        window.cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = null;
      }
    };
  }, [pdfDocument, syncCurrentPageFromScroll]);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  const goToPage = (target: number) => {
    const next = Math.min(pageCount, Math.max(1, Math.round(target)));
    const scrollElement = scrollRef.current;
    const pageElement = pageElementsRef.current[next - 1];
    if (!scrollElement || !pageElement) return;
    const top = pageElement.getBoundingClientRect().top
      - scrollElement.getBoundingClientRect().top
      + scrollElement.scrollTop
      - PAGE_PADDING_Y;
    scrollElement.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    setCurrentPage(next);
    setPageInput(String(next));
  };

  const commitPageInput = () => {
    const parsed = Number.parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) {
      goToPage(parsed);
      return;
    }
    setPageInput(String(currentPage));
  };

  const zoomOut = () => {
    setManualZoom(clampZoom(effectiveZoom / ZOOM_FACTOR));
    setFitWidth(false);
  };

  const zoomIn = () => {
    setManualZoom(clampZoom(effectiveZoom * ZOOM_FACTOR));
    setFitWidth(false);
  };

  const pages = useMemo(
    () => Array.from({ length: pageCount }, (_, index) => index),
    [pageCount],
  );

  if (loading) {
    return (
      <div className={cn("flex h-full items-center justify-center text-muted-foreground", className)}>
        <Loader2 className="size-4 animate-spin" />
      </div>
    );
  }

  if (loadError || !pdfDocument) {
    return (
      <div className={cn("p-4 text-sm text-muted-foreground", className)}>
        {loadError ?? t("panel.pdf_preview_failed")}
      </div>
    );
  }

  return (
    <div
      className={cn("flex h-full min-h-0 w-full flex-col bg-background", className)}
      data-pdf-viewer=""
      aria-label={title}
    >
      <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border bg-background px-2" data-pdf-toolbar="">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("panel.pdf_previous_page")}
          title={t("panel.pdf_previous_page")}
          disabled={currentPage <= 1}
          onClick={() => goToPage(currentPage - 1)}
        >
          <ChevronLeft />
        </Button>
        <div className="flex items-center gap-1 text-xs tabular-nums">
          <input
            aria-label={t("panel.pdf_page_number", { page: currentPage, total: pageCount })}
            value={pageInput}
            inputMode="numeric"
            onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, ""))}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitPageInput();
              } else if (event.key === "Escape") {
                setPageInput(String(currentPage));
              }
            }}
            onBlur={commitPageInput}
            className="h-6 w-10 rounded-md border border-border bg-background px-1 text-center text-xs tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <span className="whitespace-nowrap text-muted-foreground">/ {pageCount}</span>
        </div>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("panel.pdf_next_page")}
          title={t("panel.pdf_next_page")}
          disabled={currentPage >= pageCount}
          onClick={() => goToPage(currentPage + 1)}
        >
          <ChevronRight />
        </Button>
        <div className="mx-1 h-5 w-px shrink-0 bg-border" />
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("panel.pdf_zoom_out")}
          title={t("panel.pdf_zoom_out")}
          disabled={effectiveZoom <= MIN_ZOOM + 0.001}
          onClick={zoomOut}
        >
          <ZoomOut />
        </Button>
        <span className="min-w-10 shrink-0 text-center text-xs tabular-nums text-muted-foreground" data-pdf-zoom="">
          {Math.round(effectiveZoom * 100)}%
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("panel.pdf_zoom_in")}
          title={t("panel.pdf_zoom_in")}
          disabled={effectiveZoom >= MAX_ZOOM - 0.001}
          onClick={zoomIn}
        >
          <ZoomIn />
        </Button>
        <Button
          variant={fitWidth ? "secondary" : "ghost"}
          size="icon-xs"
          aria-label={t("panel.pdf_fit_width")}
          title={t("panel.pdf_fit_width")}
          aria-pressed={fitWidth}
          onClick={() => setFitWidth(true)}
        >
          <Maximize2 />
        </Button>
      </div>
      <div
        ref={scrollRef}
        className="relative min-h-0 flex-1 overflow-auto bg-muted/40"
        data-pdf-scroll=""
      >
        <div
          className="flex w-max min-w-full flex-col items-center"
          style={{ gap: PAGE_GAP, padding: `${PAGE_PADDING_Y}px ${PAGE_PADDING_X}px` }}
        >
          {pages.map((pageIndex) => {
            const size = pageSizes[pageIndex] ?? baseSize;
            const cssWidth = size.width * PDF_POINT_TO_CSS_PX * effectiveZoom;
            const cssHeight = size.height * PDF_POINT_TO_CSS_PX * effectiveZoom;
            return (
              <PdfPageView
                key={pageIndex}
                document={pdfDocument}
                pageIndex={pageIndex}
                pageCount={pageCount}
                pageSize={size}
                cssWidth={cssWidth}
                cssHeight={cssHeight}
                devicePixelRatio={devicePixelRatio}
                scrollRef={scrollRef}
                registerPage={registerPage}
                onPageSize={onPageSize}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
