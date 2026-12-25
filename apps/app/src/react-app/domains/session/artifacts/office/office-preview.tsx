/** @jsxImportSource react */
import { useEffect, useRef, useState } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { usePlatform } from "@/react-app/kernel/platform";
import { PreviewError, PreviewLoading } from "../preview";
import { OFFICE_PREVIEW_SANDBOX, officeFrameDocument } from "./office-frame-document";
import {
  clampOfficeZoom,
  OFFICE_MAX_ZOOM,
  OFFICE_MIN_ZOOM,
  parseOfficeFrameEvent,
  type OfficeFrameCommand,
  type OfficeKind,
} from "./office-frame-protocol";
import { assertPreviewableOfficeFile, OFFICE_PREVIEW_LIMITS } from "./office-package-check";

const ZOOM_FACTOR = 1.25;
const LOAD_TIMEOUT_MS = 60_000;

async function frameScript(kind: OfficeKind) {
  const module = kind === "document"
    ? await import("./document-frame?frame-script")
    : await import("./slides-frame?frame-script");
  return module.default;
}

type OfficePreviewProps = {
  kind: OfficeKind;
  title: string;
  data: ArrayBuffer;
};

export function OfficePreview({ kind, title, data }: OfficePreviewProps) {
  const platform = usePlatform();
  const openLinkRef = useRef(platform.openLink);
  openLinkRef.current = platform.openLink;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "failed" | "too-large">("loading");
  const [scale, setScale] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    let sent = false;
    setSrcDoc(null);
    setStatus("loading");
    setZoom(null);

    const onMessage = (event: MessageEvent<unknown>) => {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame) return;
      const message = parseOfficeFrameEvent(event.data);
      if (!message) return;
      switch (message.type) {
        case "ready": {
          // Hand the file over once: a later "ready" would not come from our script.
          if (sent) return;
          sent = true;
          const copy = data.slice(0);
          const command: OfficeFrameCommand = { type: "open", data: copy };
          frame.postMessage(command, "*", [copy]);
          return;
        }
        case "loaded":
          setStatus("loaded");
          return;
        case "failed":
          setStatus("failed");
          return;
        case "scale":
          setScale(message.scale);
          return;
        case "link":
          // Only as the result of a click, never on the document's own initiative.
          if (navigator.userActivation?.isActive) openLinkRef.current(message.url);
      }
    };
    window.addEventListener("message", onMessage);

    void (async () => {
      if (data.byteLength > OFFICE_PREVIEW_LIMITS.compressedBytes) {
        setStatus("too-large");
        return;
      }
      try {
        await assertPreviewableOfficeFile(kind, data);
        const script = await frameScript(kind);
        if (cancelled) return;
        const colorScheme = document.documentElement.style.colorScheme === "dark" ? "dark" : "light";
        setSrcDoc(officeFrameDocument({ script, nonce: crypto.randomUUID(), colorScheme }));
      } catch (error) {
        console.warn("Office preview refused the file", error);
        if (!cancelled) setStatus("failed");
      }
    })();

    const timer = window.setTimeout(() => {
      setStatus((current) => (current === "loading" ? "failed" : current));
    }, LOAD_TIMEOUT_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
  }, [data, kind]);

  const changeZoom = (next: number | null) => {
    setZoom(next);
    const command: OfficeFrameCommand = { type: "zoom", zoom: next };
    frameRef.current?.contentWindow?.postMessage(command, "*");
  };

  if (status === "failed") return <PreviewError message={t("panel.office_preview_failed")} />;
  if (status === "too-large") return <PreviewError message={t("panel.office_too_large")} />;

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background" data-office-preview={kind}>
      <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-2">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("panel.pdf_zoom_out")}
          title={t("panel.pdf_zoom_out")}
          disabled={status !== "loaded" || scale <= OFFICE_MIN_ZOOM}
          onClick={() => changeZoom(clampOfficeZoom(scale / ZOOM_FACTOR))}
        >
          <ZoomOut />
        </Button>
        <span className="min-w-10 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
          {status === "loaded" ? `${Math.round(scale * 100)}%` : ""}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("panel.pdf_zoom_in")}
          title={t("panel.pdf_zoom_in")}
          disabled={status !== "loaded" || scale >= OFFICE_MAX_ZOOM}
          onClick={() => changeZoom(clampOfficeZoom(scale * ZOOM_FACTOR))}
        >
          <ZoomIn />
        </Button>
        <Button
          variant={zoom === null ? "secondary" : "ghost"}
          size="icon-xs"
          aria-label={t("panel.pdf_fit_width")}
          title={t("panel.pdf_fit_width")}
          aria-pressed={zoom === null}
          disabled={status !== "loaded"}
          onClick={() => changeZoom(null)}
        >
          <Maximize2 />
        </Button>
        <span className="ms-auto truncate ps-2 text-xs text-muted-foreground" title={t("panel.office_approximate_hint")}>
          {t("panel.office_approximate")}
        </span>
      </div>
      <div className="relative min-h-0 flex-1 bg-muted/40">
        {srcDoc ? (
          <iframe
            ref={frameRef}
            srcDoc={srcDoc}
            title={title}
            sandbox={OFFICE_PREVIEW_SANDBOX}
            className="h-full w-full border-0"
          />
        ) : null}
        {status === "loading" ? <PreviewLoading className="absolute inset-0" /> : null}
      </div>
    </div>
  );
}
