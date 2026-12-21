/** @jsxImportSource react */
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { ArrowLeft, ArrowRight, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import {
  globalExtensionsRoute,
  workspaceExtensionsRoute,
  workspaceSettingsRoute,
} from "../../shell/workspace-routes";
import {
  clearProductTourRequest,
  getHelpProgress,
  markChecklistItemForTour,
  markProductTourSeen,
  OPEN_PRODUCT_TOUR_EVENT,
  pendingProductTourContext,
  pendingProductTourId,
  type ProductTourContext,
  type ProductTourId,
} from "./help-progress";
import { computeTourCardLayout, type TourRect } from "./tour-card-layout";

type TourStep = {
  id: string;
  selector: string | null;
  titleKey: string;
  bodyKey: string;
  nextKey?: string;
  route?: (context: ProductTourContext) => string;
  clickSelector?: string;
};

function libraryRoute(context: ProductTourContext, path?: string) {
  const workspaceId = context.workspaceId?.trim();
  return workspaceId ? workspaceExtensionsRoute(workspaceId, path) : globalExtensionsRoute(path);
}

function settingsRoute(context: ProductTourContext, tab: string) {
  const workspaceId = context.workspaceId?.trim();
  return workspaceId ? workspaceSettingsRoute(workspaceId, tab) : `/settings/${tab}`;
}

const TOUR_STEPS: Record<ProductTourId, TourStep[]> = {
  essential: [
    { id: "workspace", selector: '[data-tour="workspace"]', titleKey: "tour.workspace.title", bodyKey: "tour.workspace.body" },
    { id: "session", selector: '[data-tour="session"]', titleKey: "tour.session.title", bodyKey: "tour.session.body" },
    { id: "model", selector: '[data-tour="model"]', titleKey: "tour.model.title", bodyKey: "tour.model.body" },
    { id: "providers", selector: '[data-tour="providers"]', titleKey: "tour.providers.title", bodyKey: "tour.providers.body" },
    { id: "files", selector: '[data-tour="files"]', titleKey: "tour.files.title", bodyKey: "tour.files.body" },
    { id: "browser", selector: '[data-tour="browser"]', titleKey: "tour.browser.title", bodyKey: "tour.browser.body" },
    { id: "library", selector: '[data-tour="library"]', titleKey: "tour.library.title", bodyKey: "tour.library.body" },
    { id: "help", selector: null, titleKey: "tour.help.title", bodyKey: "tour.help.body" },
  ],
  create_workspace: [
    {
      id: "create-workspace-entry",
      selector: '[data-tour="workspace-add"]',
      titleKey: "tour.create_workspace_entry.title",
      bodyKey: "tour.create_workspace_entry.body",
      nextKey: "tour.open",
    },
    {
      id: "create-workspace-folder",
      selector: '[data-tour="create-workspace-folder"]',
      clickSelector: '[data-tour="workspace-add"]',
      titleKey: "tour.create_workspace_folder.title",
      bodyKey: "tour.create_workspace_folder.body",
    },
    {
      id: "create-workspace-confirm",
      selector: '[data-tour="create-workspace-confirm"]',
      titleKey: "tour.create_workspace_confirm.title",
      bodyKey: "tour.create_workspace_confirm.body",
    },
  ],
  start_session: [
    {
      id: "start-session-workspace",
      selector: '[data-tour="workspace-item"]',
      titleKey: "tour.start_session_workspace.title",
      bodyKey: "tour.start_session_workspace.body",
    },
    {
      id: "start-session-new",
      selector: '[data-tour="session"]',
      titleKey: "tour.start_session_new.title",
      bodyKey: "tour.start_session_new.body",
    },
    {
      id: "start-session-model",
      selector: '[data-tour="model"]',
      titleKey: "tour.start_session_model.title",
      bodyKey: "tour.start_session_model.body",
    },
    {
      id: "start-session-composer",
      selector: '[data-tour="composer"]',
      titleKey: "tour.start_session_composer.title",
      bodyKey: "tour.start_session_composer.body",
    },
    {
      id: "start-session-send",
      selector: '[data-tour="composer-send"]',
      titleKey: "tour.start_session_send.title",
      bodyKey: "tour.start_session_send.body",
    },
  ],
  external_providers: [
    {
      id: "external-providers-entry",
      selector: '[data-tour="providers"]',
      titleKey: "tour.external_providers_entry.title",
      bodyKey: "tour.external_providers_entry.body",
      nextKey: "tour.open_settings",
    },
    {
      id: "external-providers-tab",
      selector: '[data-tour="settings-tab-ai"]',
      titleKey: "tour.external_providers_tab.title",
      bodyKey: "tour.external_providers_tab.body",
      nextKey: "tour.open",
      route: (context) => settingsRoute(context, "general"),
    },
    {
      id: "external-providers-connect",
      selector: '[data-tour="ai-connect-provider"]',
      titleKey: "tour.external_providers_connect.title",
      bodyKey: "tour.external_providers_connect.body",
      nextKey: "tour.open",
      route: (context) => settingsRoute(context, "ai"),
    },
    {
      id: "external-providers-pick",
      selector: '[data-tour="provider-auth-list"]',
      clickSelector: '[data-tour="ai-connect-provider"]',
      titleKey: "tour.external_providers_pick.title",
      bodyKey: "tour.external_providers_pick.body",
    },
  ],
  ollama: [
    {
      id: "ollama-library-entry",
      selector: '[data-tour="library"]',
      titleKey: "tour.ollama_entry.title",
      bodyKey: "tour.ollama_entry.body",
      nextKey: "tour.open_library",
    },
    {
      id: "ollama-card",
      selector: '[data-tour="library-ollama"]',
      titleKey: "tour.ollama_card.title",
      bodyKey: "tour.ollama_card.body",
      nextKey: "tour.open",
      route: (context) => libraryRoute(context),
    },
    {
      id: "ollama-config",
      selector: '[data-tour="ollama-config"]',
      titleKey: "tour.ollama_config.title",
      bodyKey: "tour.ollama_config.body",
      route: (context) => libraryRoute(context, "ollama"),
    },
  ],
  pleiades: [
    {
      id: "pleiades-library-entry",
      selector: '[data-tour="library"]',
      titleKey: "tour.pleiades_entry.title",
      bodyKey: "tour.pleiades_entry.body",
      nextKey: "tour.open_library",
    },
    {
      id: "pleiades-card",
      selector: '[data-tour="library-pleiades"]',
      titleKey: "tour.pleiades_card.title",
      bodyKey: "tour.pleiades_card.body",
      nextKey: "tour.open",
      route: (context) => libraryRoute(context),
    },
    {
      id: "pleiades-url",
      selector: "#pleiades-base-url",
      titleKey: "tour.pleiades_url.title",
      bodyKey: "tour.pleiades_url.body",
      route: (context) => libraryRoute(context, "pleiades"),
    },
  ],
  documents: [
    {
      id: "documents-library-entry",
      selector: '[data-tour="library"]',
      titleKey: "tour.documents_entry.title",
      bodyKey: "tour.documents_entry.body",
      nextKey: "tour.open_library",
    },
    {
      id: "documents-filter",
      selector: '[data-tour="library-filter-template"]',
      titleKey: "tour.documents_filter.title",
      bodyKey: "tour.documents_filter.body",
      nextKey: "tour.open",
      route: (context) => libraryRoute(context),
    },
    {
      id: "documents-new",
      selector: '[data-tour="templates-new"]',
      titleKey: "tour.documents_new.title",
      bodyKey: "tour.documents_new.body",
      route: (context) => libraryRoute(context, "templates"),
    },
    { id: "documents-import", selector: '[data-tour="templates-import"]', titleKey: "tour.documents_import.title", bodyKey: "tour.documents_import.body" },
    { id: "documents-use", selector: '[data-tour="templates-view"]', titleKey: "tour.documents_use.title", bodyKey: "tour.documents_use.body" },
  ],
  prompts: [
    {
      id: "prompts-settings-entry",
      selector: '[data-tour="providers"]',
      titleKey: "tour.prompts_entry.title",
      bodyKey: "tour.prompts_entry.body",
      nextKey: "tour.open_settings",
    },
    {
      id: "prompts-settings-tab",
      selector: '[data-tour="settings-tab-prompts"]',
      titleKey: "tour.prompts_tab.title",
      bodyKey: "tour.prompts_tab.body",
      nextKey: "tour.open",
      route: (context) => settingsRoute(context, "general"),
    },
    {
      id: "prompts-new",
      selector: '[data-tour="prompts-new"]',
      titleKey: "tour.prompts_new.title",
      bodyKey: "tour.prompts_new.body",
      route: (context) => settingsRoute(context, "prompts"),
    },
    { id: "prompts-io", selector: '[data-tour="prompts-io"]', titleKey: "tour.prompts_io.title", bodyKey: "tour.prompts_io.body" },
    { id: "prompts-search", selector: '[data-tour="prompts-search"]', titleKey: "tour.prompts_search.title", bodyKey: "tour.prompts_search.body" },
  ],
  rag: [
    {
      id: "rag-settings-entry",
      selector: '[data-tour="providers"]',
      titleKey: "tour.rag_entry.title",
      bodyKey: "tour.rag_entry.body",
      nextKey: "tour.open_settings",
    },
    {
      id: "rag-settings-tab",
      selector: '[data-tour="settings-tab-workspace"]',
      titleKey: "tour.rag_tab.title",
      bodyKey: "tour.rag_tab.body",
      nextKey: "tour.open",
      route: (context) => settingsRoute(context, "general"),
    },
    {
      id: "rag-panel",
      selector: '[data-tour="rag-panel"]',
      titleKey: "tour.rag_panel.title",
      bodyKey: "tour.rag_panel.body",
      route: (context) => settingsRoute(context, "workspace"),
    },
    { id: "rag-toggle", selector: '[data-tour="rag-toggle"]', titleKey: "tour.rag_toggle.title", bodyKey: "tour.rag_toggle.body" },
    { id: "rag-actions", selector: '[data-tour="rag-actions"]', titleKey: "tour.rag_actions.title", bodyKey: "tour.rag_actions.body" },
  ],
  browser: [
    {
      id: "browser-entry",
      selector: '[data-tour="browser"]',
      titleKey: "tour.browser_entry.title",
      bodyKey: "tour.browser_entry.body",
      nextKey: "tour.open",
    },
    {
      id: "browser-toolbar",
      selector: '[data-tour="browser-toolbar"]',
      clickSelector: '[data-tour="browser"]',
      titleKey: "tour.browser_toolbar.title",
      bodyKey: "tour.browser_toolbar.body",
    },
    {
      id: "browser-guards",
      selector: null,
      titleKey: "tour.browser_guards.title",
      bodyKey: "tour.browser_guards.body",
    },
  ],
};

type TargetRect = TourRect;

type ProductTourProps = {
  readyToTour: boolean;
  autoStart?: boolean;
};

function workspaceIsReady(): boolean {
  return typeof document !== "undefined"
    && Boolean(document.querySelector('[data-rocket-workspace-ready="true"]'));
}

export function ProductTour({ readyToTour, autoStart = true }: ProductTourProps) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [activeTour, setActiveTour] = useState<ProductTourId>("essential");
  const [stepIndex, setStepIndex] = useState(0);
  const [context, setContext] = useState<ProductTourContext>({});
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const steps = TOUR_STEPS[activeTour];
  const step = steps[stepIndex] ?? steps[0];

  const close = useCallback(() => {
    setOpen(false);
    markProductTourSeen(activeTour);
    clearProductTourRequest();
  }, [activeTour]);

  const finish = useCallback(() => {
    markChecklistItemForTour(activeTour);
    close();
  }, [activeTour, close]);

  const openTour = useCallback((tourId: ProductTourId, nextContext: ProductTourContext = {}) => {
    setActiveTour(tourId);
    setStepIndex(0);
    setContext(nextContext);
    setTargetRect(null);
    setOpen(true);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ tourId?: ProductTourId; context?: ProductTourContext }>).detail;
      const tourId = detail?.tourId && TOUR_STEPS[detail.tourId] ? detail.tourId : "essential";
      const nextContext = detail?.context ?? {};
      if (!readyToTour) return;
      if (nextContext.workspaceId && !workspaceIsReady()) return;
      openTour(tourId, nextContext);
    };
    window.addEventListener(OPEN_PRODUCT_TOUR_EVENT, handleRequest);
    return () => window.removeEventListener(OPEN_PRODUCT_TOUR_EVENT, handleRequest);
  }, [openTour, readyToTour]);

  useEffect(() => {
    if (!readyToTour || open) return;

    const tryOpenPendingTour = () => {
      const requested = pendingProductTourId();
      if (!requested) return false;
      const nextContext = pendingProductTourContext();
      if (nextContext.workspaceId && !workspaceIsReady()) return false;
      clearProductTourRequest();
      openTour(requested, nextContext);
      return true;
    };

    if (tryOpenPendingTour()) return;

    const progress = getHelpProgress();
    const autoStartPending =
      autoStart && !progress.tourSeen && !progress.toursSeen.essential;
    if (!autoStartPending && !pendingProductTourId()) return;

    let elapsed = 0;
    const timer = window.setInterval(() => {
      if (tryOpenPendingTour()) {
        window.clearInterval(timer);
        return;
      }
      if (!autoStartPending) return;
      if (document.querySelector('[data-rocket-welcome-dialog="open"]')) {
        elapsed = 0;
        return;
      }
      const current = getHelpProgress();
      if (current.tourSeen || current.toursSeen.essential) {
        window.clearInterval(timer);
        return;
      }
      elapsed += 250;
      if (
        document.querySelector('[data-tour="session"]')
        && workspaceIsReady()
      ) {
        window.clearInterval(timer);
        openTour("essential");
      } else if (elapsed >= 30_000) {
        window.clearInterval(timer);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [autoStart, open, openTour, readyToTour]);

  useEffect(() => {
    if (!open) return;
    if (step.route) navigate(step.route(context));
    if (step.clickSelector) {
      const targetPresent = step.selector ? document.querySelector(step.selector) : null;
      if (!targetPresent) {
        (document.querySelector(step.clickSelector) as HTMLElement | null)?.click();
      }
    }
  }, [context, navigate, open, step]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "ArrowRight") {
        setStepIndex((current) => (current >= steps.length - 1 ? current : current + 1));
      } else if (event.key === "ArrowLeft") {
        setStepIndex((current) => Math.max(0, current - 1));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [close, open, steps.length]);

  const measureTarget = useCallback((options?: { scroll?: boolean }) => {
    if (!open || !step.selector) {
      setTargetRect(null);
      return false;
    }
    const element = document.querySelector(step.selector) as HTMLElement | null;
    if (!element) {
      setTargetRect(null);
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setTargetRect(null);
      return false;
    }
    const outOfView = rect.top < 0
      || rect.left < 0
      || rect.bottom > window.innerHeight
      || rect.right > window.innerWidth;
    if (options?.scroll || outOfView) {
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    const next = options?.scroll || outOfView ? element.getBoundingClientRect() : rect;
    const measured: TargetRect = {
      top: next.top,
      left: next.left,
      width: next.width,
      height: next.height,
      bottom: next.bottom,
      right: next.right,
    };
    setTargetRect((current) => (
      current
      && current.top === measured.top
      && current.left === measured.left
      && current.width === measured.width
      && current.height === measured.height
      && current.bottom === measured.bottom
      && current.right === measured.right
        ? current
        : measured
    ));
    return true;
  }, [open, step.selector]);

  useLayoutEffect(() => {
    if (!open) return;
    setTargetRect(null);
    let cancelled = false;
    let tries = 0;
    let timer: number | null = null;
    const attempt = () => {
      if (cancelled) return;
      const found = measureTarget({ scroll: true });
      if (!found && tries < 60) {
        tries += 1;
        timer = window.setTimeout(attempt, 100);
      }
    };
    attempt();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [measureTarget, open, stepIndex, activeTour]);

  useEffect(() => {
    if (!open) return;
    const handle = () => measureTarget();
    window.addEventListener("resize", handle);
    window.addEventListener("scroll", handle, true);
    // Library/settings views can reorder or shift their rows after the first
    // measurement (async inventory, layout changes), so keep the spotlight
    // glued to the current target element while the tour is open.
    const timer = window.setInterval(handle, 150);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", handle);
      window.removeEventListener("scroll", handle, true);
    };
  }, [measureTarget, open]);

  const cardStyle = useMemo(() => {
    if (typeof window === "undefined") return undefined;
    const browserContent = document.querySelector('[data-tour="browser-content"]');
    const avoidRect = browserContent instanceof HTMLElement
      ? browserContent.getBoundingClientRect()
      : null;
    return computeTourCardLayout({
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      targetRect,
      avoidRect,
    });
  }, [targetRect, step]);

  if (!open || typeof document === "undefined") return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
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
              {t("tour.step_of", { current: stepIndex + 1, total: steps.length })}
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
                if (isLast) finish();
                else setStepIndex((current) => Math.min(steps.length - 1, current + 1));
              }}
            >
              {isLast ? t("tour.finish") : t(step.nextKey ?? "tour.next")}
              {!isLast ? <ArrowRight className="size-3.5" /> : null}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
