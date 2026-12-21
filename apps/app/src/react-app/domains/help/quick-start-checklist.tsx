/** @jsxImportSource react */
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { BookOpen, CheckCircle2, Circle, RotateCcw, X } from "lucide-react";

import { t } from "@/i18n";
import { PLEIADES_PROVIDER_ID } from "@/app/lib/pleiades";
import {
  requestProductTour,
  setHelpProgress,
  useHelpProgress,
  type ProductTourId,
} from "./help-progress";

type QuickStartChecklistProps = {
  workspaceId: string;
  connectedProviderIds: string[];
};

type QuickStartItem = {
  id: string;
  labelKey: string;
  route: (workspaceId: string) => string;
  tourId?: ProductTourId;
};

const QUICK_START_ITEMS: QuickStartItem[] = [
  {
    id: "create_workspace",
    labelKey: "quick_start.create_workspace",
    route: () => "/session",
    tourId: "create_workspace",
  },
  {
    id: "start_session",
    labelKey: "quick_start.start_session",
    route: () => "/session",
    tourId: "start_session",
  },
  {
    id: "external_providers",
    labelKey: "quick_start.external_providers",
    route: () => "/settings/ai",
    tourId: "external_providers",
  },
  {
    id: "ollama",
    labelKey: "quick_start.ollama",
    route: () => "/settings/extensions/ollama",
    tourId: "ollama",
  },
  {
    id: "pleiades",
    labelKey: "quick_start.pleiades",
    route: () => "/settings/extensions/pleiades",
    tourId: "pleiades",
  },
  {
    id: "rag",
    labelKey: "quick_start.rag",
    route: (workspaceId) => workspaceId
      ? `/workspace/${encodeURIComponent(workspaceId)}/settings/workspace`
      : "/settings/workspace",
    tourId: "rag",
  },
  {
    id: "templates",
    labelKey: "quick_start.templates",
    route: () => "/settings/extensions/templates",
    tourId: "documents",
  },
  {
    id: "prompts",
    labelKey: "quick_start.prompts",
    route: () => "/settings/prompts",
    tourId: "prompts",
  },
  {
    id: "browser",
    labelKey: "quick_start.browser",
    route: () => "/help/trabalhar/arquivos-e-navegador",
  },
];

export function QuickStartChecklist({ workspaceId, connectedProviderIds }: QuickStartChecklistProps) {
  const navigate = useNavigate();
  const progress = useHelpProgress();
  const pleiadesConnected = connectedProviderIds.includes(PLEIADES_PROVIDER_ID);

  useEffect(() => {
    if (!pleiadesConnected) return;
    if (progress.checklistDone.pleiades) return;
    setHelpProgress((current) => ({
      ...current,
      checklistDone: { ...current.checklistDone, pleiades: true },
    }));
  }, [pleiadesConnected, progress.checklistDone.pleiades]);

  if (progress.checklistDismissed) return null;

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
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {t("quick_start.title")}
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
      <ul className="space-y-0.5">
        {QUICK_START_ITEMS.map((item) => {
          const done = progress.checklistDone[item.id] === true;
          return (
            <li key={item.id} className="flex items-start gap-1.5">
              <button
                type="button"
                className="mt-1 flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground"
                aria-label={item.labelKey}
                aria-pressed={done}
                onClick={() => toggleDone(item.id)}
              >
                {done ? <CheckCircle2 className="size-3.5 text-primary" /> : <Circle className="size-3.5" />}
              </button>
              <button
                type="button"
                className={`min-w-0 flex-1 rounded-md px-1 py-0.5 text-left text-[11.5px] leading-snug transition-colors hover:bg-sidebar-accent ${
                  done ? "text-muted-foreground line-through" : "text-sidebar-foreground/85"
                }`}
                onClick={() => {
                  if (item.tourId) {
                    requestProductTour(item.tourId, { workspaceId });
                    return;
                  }
                  navigate(item.route(workspaceId));
                }}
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
          onClick={() => requestProductTour("essential", { workspaceId })}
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
