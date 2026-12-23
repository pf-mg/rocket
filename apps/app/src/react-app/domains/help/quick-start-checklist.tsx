/** @jsxImportSource react */
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { BookOpen, CheckCircle2, Circle, RotateCcw, X } from "lucide-react";

import { t } from "@/i18n";
import { readLastSessionFor } from "../../shell/session-memory";
import {
  checklistItemsForConnectedProviders,
  markChecklistItemsDone,
  requestProductTour,
  setHelpProgress,
  useHelpProgress,
  type ProductTourId,
} from "./help-progress";
import { tourEntryRoute } from "./tour-navigation";

type QuickStartChecklistProps = {
  workspaceId: string;
  connectedProviderIds: string[];
};

type QuickStartItem = {
  id: string;
  labelKey: string;
  tourId: ProductTourId;
};

const QUICK_START_ITEMS: QuickStartItem[] = [
  {
    id: "create_workspace",
    labelKey: "quick_start.create_workspace",
    tourId: "create_workspace",
  },
  {
    id: "start_session",
    labelKey: "quick_start.start_session",
    tourId: "start_session",
  },
  {
    id: "external_providers",
    labelKey: "quick_start.external_providers",
    tourId: "external_providers",
  },
  {
    id: "ollama",
    labelKey: "quick_start.ollama",
    tourId: "ollama",
  },
  {
    id: "pleiades",
    labelKey: "quick_start.pleiades",
    tourId: "pleiades",
  },
  {
    id: "rag",
    labelKey: "quick_start.rag",
    tourId: "rag",
  },
  {
    id: "templates",
    labelKey: "quick_start.templates",
    tourId: "documents",
  },
  {
    id: "prompts",
    labelKey: "quick_start.prompts",
    tourId: "prompts",
  },
  {
    id: "browser",
    labelKey: "quick_start.browser",
    tourId: "browser",
  },
];

export function QuickStartChecklist({ workspaceId, connectedProviderIds }: QuickStartChecklistProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const progress = useHelpProgress();

  useEffect(() => {
    const completedIds = checklistItemsForConnectedProviders(
      connectedProviderIds,
      progress.checklistDone,
    );
    if (completedIds.length > 0) markChecklistItemsDone(completedIds);
  }, [connectedProviderIds, progress.checklistDone]);

  if (progress.checklistDismissed) return null;

  const doneCount = QUICK_START_ITEMS.filter((item) => progress.checklistDone[item.id] === true).length;

  const startTour = (tourId: ProductTourId) => {
    const state = location.state as { sessionId?: string | null } | null;
    const route = tourEntryRoute({
      pathname: location.pathname,
      workspaceId,
      stateSessionId: state?.sessionId,
      rememberedSessionId: readLastSessionFor(workspaceId),
    });
    if (route) navigate(route, { state: location.state });
    requestProductTour(tourId, { workspaceId });
  };

  const toggleDone = (id: string) => {
    setHelpProgress((current) => ({
      ...current,
      checklistDone: { ...current.checklistDone, [id]: !current.checklistDone[id] },
    }));
  };

  return (
    <section
      data-testid="quick-start-checklist"
      className="group-data-[collapsible=icon]:hidden mx-2 mt-3 rounded-xl border border-sidebar-border/70 bg-sidebar-accent/30 p-2.5"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {t("quick_start.title")}
        </span>
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-amber-3/70 px-1.5 py-0.5 text-[9.5px] font-semibold leading-none tabular-nums text-amber-12 dark:bg-amber-4/15 dark:text-amber-9">
            {doneCount}/{QUICK_START_ITEMS.length}
          </span>
          <button
            type="button"
            className="flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
            aria-label={t("quick_start.dismiss")}
            title={t("quick_start.dismiss")}
            onClick={() => setHelpProgress((current) => ({ ...current, checklistDismissed: true }))}
          >
            <X className="size-3" />
          </button>
        </div>
      </div>
      <div className="mb-2 h-1 overflow-hidden rounded-full bg-sidebar-border/50" aria-hidden="true">
        <div
          className="h-full rounded-full bg-amber-9/90 transition-[width] duration-300 ease-out motion-reduce:transition-none"
          style={{ width: `${(doneCount / QUICK_START_ITEMS.length) * 100}%` }}
        />
      </div>
      <ul className="space-y-0.5">
        {QUICK_START_ITEMS.map((item) => {
          const done = progress.checklistDone[item.id] === true;
          return (
            <li key={item.id} className="flex items-start gap-1.5">
              <button
                type="button"
                className="mt-1 flex size-4 shrink-0 items-center justify-center rounded-sm text-sidebar-foreground/45 transition-colors hover:text-foreground"
                aria-label={item.labelKey}
                aria-pressed={done}
                onClick={() => toggleDone(item.id)}
              >
                {done ? <CheckCircle2 className="size-3.5 text-amber-10 dark:text-amber-9" /> : <Circle className="size-3.5" />}
              </button>
              <button
                type="button"
                className={`min-w-0 flex-1 rounded-md px-1 py-0.5 text-left text-[11.5px] leading-snug transition-colors hover:bg-sidebar-accent ${
                  done ? "text-muted-foreground line-through" : "text-sidebar-foreground/85"
                }`}
                onClick={() => startTour(item.tourId)}
              >
                {t(item.labelKey)}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex items-center gap-2 border-t border-sidebar-border/60 pt-1.5">
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
          onClick={() => startTour("essential")}
        >
          <RotateCcw className="size-3" />
          {t("quick_start.replay_tour")}
        </button>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
          onClick={() => navigate("/help")}
        >
          <BookOpen className="size-3" />
          {t("quick_start.open_help")}
        </button>
      </div>
    </section>
  );
}
