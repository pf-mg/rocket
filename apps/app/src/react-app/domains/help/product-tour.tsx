/** @jsxImportSource react */
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import {
  clearProductTourRequest,
  hasProductTourRequest,
  markProductTourSeen,
  OPEN_PRODUCT_TOUR_EVENT,
} from "./help-progress";

type TourStep = {
  id: string;
  selector: string | null;
  titleKey: string;
  bodyKey: string;
};

const TOUR_STEPS: TourStep[] = [
  { id: "workspace", selector: '[data-tour="workspace"]', titleKey: "tour.workspace.title", bodyKey: "tour.workspace.body" },
  { id: "session", selector: '[data-tour="session"]', titleKey: "tour.session.title", bodyKey: "tour.session.body" },
  { id: "model", selector: '[data-tour="model"]', titleKey: "tour.model.title", bodyKey: "tour.model.body" },
  { id: "providers", selector: '[data-tour="providers"]', titleKey: "tour.providers.title", bodyKey: "tour.providers.body" },
  { id: "files", selector: '[data-tour="files"]', titleKey: "tour.files.title", bodyKey: "tour.files.body" },
  { id: "browser", selector: '[data-tour="browser"]', titleKey: "tour.browser.title", bodyKey: "tour.browser.body" },
  { id: "library", selector: '[data-tour="library"]', titleKey: "tour.library.title", bodyKey: "tour.library.body" },
  { id: "help", selector: null, titleKey: "tour.help.title", bodyKey: "tour.help.body" },
];

type TargetRect = {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
};

type ProductTourProps = {
  readyToTour: boolean;
  autoStart?: boolean;
};

export function ProductTour({ readyToTour, autoStart = true }: ProductTourProps) {
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0];

  const close = useCallback(() => {
    setOpen(false);
    markProductTourSeen();
    clearProductTourRequest();
  }, []);

  const openAtStart = useCallback(() => {
    setStepIndex(0);
    setOpen(true);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleRequest = () => openAtStart();
    window.addEventListener(OPEN_PRODUCT_TOUR_EVENT, handleRequest);
    return () => window.removeEventListener(OPEN_PRODUCT_TOUR_EVENT, handleRequest);
  }, [openAtStart]);

  useEffect(() => {
    if (!readyToTour) return;
    if (hasProductTourRequest()) {
      clearProductTourRequest();
      openAtStart();
      return;
    }
    if (hasProductTourRequest() || open) return;
    if (!autoStart) return;
    let progressTourSeen = false;
    try {
      const raw = window.localStorage.getItem("rocket.help.progress.v1");
      progressTourSeen = Boolean(raw && JSON.parse(raw).tourSeen === true);
    } catch {
      progressTourSeen = false;
    }
    if (progressTourSeen) return;
    const timer = window.setTimeout(() => openAtStart(), 650);
    return () => window.clearTimeout(timer);
  }, [autoStart, open, openAtStart, readyToTour]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "ArrowRight") {
        setStepIndex((current) => (current >= TOUR_STEPS.length - 1 ? current : current + 1));
      } else if (event.key === "ArrowLeft") {
        setStepIndex((current) => Math.max(0, current - 1));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [close, open]);

  const measureTarget = useCallback(() => {
    if (!open || !step.selector) {
      setTargetRect(null);
      return;
    }
    const element = document.querySelector(step.selector) as HTMLElement | null;
    if (!element) {
      setTargetRect(null);
      return;
    }
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setTargetRect(null);
      return;
    }
    setTargetRect({
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      bottom: rect.bottom,
      right: rect.right,
    });
  }, [open, step.selector]);

  useLayoutEffect(() => {
    measureTarget();
  }, [measureTarget, stepIndex, open]);

  useEffect(() => {
    if (!open) return;
    const handle = () => measureTarget();
    window.addEventListener("resize", handle);
    window.addEventListener("scroll", handle, true);
    return () => {
      window.removeEventListener("resize", handle);
      window.removeEventListener("scroll", handle, true);
    };
  }, [measureTarget, open]);

  const cardStyle = useMemo(() => {
    if (typeof window === "undefined" || !targetRect) return undefined;
    const margin = 16;
    const cardWidth = Math.min(340, window.innerWidth - margin * 2);
    const estimatedHeight = 210;
    const preferBelow = targetRect.bottom + 16 + estimatedHeight <= window.innerHeight;
    const top = preferBelow
      ? Math.min(targetRect.bottom + 16, window.innerHeight - estimatedHeight - margin)
      : Math.max(margin, targetRect.top - 16 - estimatedHeight);
    const left = Math.min(
      Math.max(margin, targetRect.left + targetRect.width / 2 - cardWidth / 2),
      window.innerWidth - cardWidth - margin,
    );
    return { top, left, width: cardWidth };
  }, [targetRect]);

  if (!open || typeof document === "undefined") return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;
  const hasTarget = targetRect !== null;

  return createPortal(
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label={t("help.rocket_help")}>
      {hasTarget && targetRect ? (
        <div
          className="pointer-events-none fixed rounded-xl border-2 border-primary transition-[top,left,width,height] duration-150"
          style={{
            top: Math.max(4, targetRect.top - 6),
            left: Math.max(4, targetRect.left - 6),
            width: Math.min(window.innerWidth - 8, targetRect.width + 12),
            height: Math.min(window.innerHeight - 8, targetRect.height + 12),
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)",
          }}
        />
      ) : (
        <div className="fixed inset-0 bg-black/55" />
      )}

      <div
        className={
          cardStyle
            ? "fixed rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl"
            : "fixed left-1/2 top-1/2 w-[min(380px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-2xl"
        }
        style={cardStyle}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {t("tour.step_of", { current: stepIndex + 1, total: TOUR_STEPS.length })}
            </div>
            <h2 className="mt-1.5 text-sm font-semibold text-foreground">{t(step.titleKey)}</h2>
          </div>
          <button
            type="button"
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={t("tour.skip")}
            onClick={close}
          >
            <X className="size-3.5" />
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t(step.bodyKey)}</p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            onClick={close}
          >
            {t("tour.skip")}
          </button>
          <div className="flex items-center gap-1.5">
            {!isFirst ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStepIndex((current) => Math.max(0, current - 1))}
              >
                <ArrowLeft className="size-3.5" />
                {t("tour.back")}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (isLast) close();
                else setStepIndex((current) => Math.min(TOUR_STEPS.length - 1, current + 1));
              }}
            >
              {isLast ? t("tour.finish") : t("tour.next")}
              {!isLast ? <ArrowRight className="size-3.5" /> : null}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
