/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, FileText, Globe, Table2, X, Zap } from "lucide-react";

import { DEFAULT_MODEL } from "@/app/constants";
import type { ComposerAttachment } from "@/app/types";
import { t } from "@/i18n";
import { resolveOrganizationPromptCardContent } from "@/components/chat/task-suggestions";
import { useCheckDesktopRestriction, useOrgRestrictions } from "@/react-app/domains/cloud/desktop-config-provider";
import { useDenAuth } from "@/react-app/domains/cloud/den-auth-provider";
import {
  getOpenWorkModelsActionUrl,
  hideOpenWorkModelsPromo,
  isOpenWorkModelsPromoHidden,
  openWorkModelsPromoChangedEvent,
  useOpenWorkModelsPromoEligibility,
} from "@/react-app/domains/cloud/openwork-models-promo";
import { usePlatform } from "@/react-app/kernel/platform";
import { useShellConfig } from "@/react-app/shell/shell-config";
import { NewTaskComposer, type NewTaskComposerContext } from "./new-task-composer";

type HeroSuggestion = {
  title: string;
  description: string;
  prompt: string;
};

const SUGGESTION_ICONS = [CalendarDays, Table2, FileText, Globe] as const;

function buildDefaultSuggestions(): HeroSuggestion[] {
  return [
    {
      title: t("session.suggest_week_title"),
      description: t("session.suggest_week_desc"),
      prompt: t("session.suggest_week_prompt"),
    },
    {
      title: t("session.suggest_spreadsheet_title"),
      description: t("session.suggest_spreadsheet_desc"),
      prompt: t("session.suggest_spreadsheet_prompt"),
    },
    {
      title: t("session.suggest_document_title"),
      description: t("session.suggest_document_desc"),
      prompt: t("session.suggest_document_prompt"),
    },
    {
      title: t("session.suggest_webtask_title"),
      description: t("session.suggest_webtask_desc"),
      prompt: t("session.suggest_webtask_prompt"),
    },
  ];
}

export type SessionEmptyHeroProps = {
  providerCount: number;
  /** Disable submission while a default workspace is being prepared. */
  busy?: boolean;
  /** Called with the task prompt and attachments; the caller creates the session (and workspace if needed). */
  onRunTask: (prompt: string, attachments: ComposerAttachment[]) => void;
  onOpenProviderAuth?: () => void;
  /** Workspace-scoped wiring for the full composer (skills, agents, models). */
  composer?: NewTaskComposerContext | null;
};

/**
 * Paper "first chat" empty state: the real session composer front and
 * center with suggestion cards below. Suggestions come from desktop
 * policies (organization onboarding prompts) when configured, with
 * built-in defaults otherwise.
 */
export function SessionEmptyHero(props: SessionEmptyHeroProps) {
  const [prompt, setPrompt] = useState("");
  const orgRestrictions = useOrgRestrictions();
  const checkDesktopRestriction = useCheckDesktopRestriction();
  const canAddProviders = !checkDesktopRestriction({ restriction: "allowCustomProviders" });
  const platform = usePlatform();
  const { config: shellConfig } = useShellConfig();
  const denAuth = useDenAuth();
  const openWorkModelsPromoEligible = useOpenWorkModelsPromoEligibility();
  const [modelsPromoHidden, setModelsPromoHidden] = useState(isOpenWorkModelsPromoHidden);

  useEffect(() => {
    const handlePromoChanged = () => setModelsPromoHidden(isOpenWorkModelsPromoHidden());
    window.addEventListener(openWorkModelsPromoChangedEvent, handlePromoChanged);
    return () => window.removeEventListener(openWorkModelsPromoChangedEvent, handlePromoChanged);
  }, []);

  // Quiet inline lead to OpenWork Models: replaces the old startup dialog
  // interrupt. Shown only while the session runs on the free starter model
  // (the built-in `opencode` provider) and the hosted offering applies.
  // Hidden in the Rocket local-first profile (cloudSignin false).
  const onFreeStarterModel = props.composer?.selectedModel.providerID === DEFAULT_MODEL.providerID;
  const showModelsHint =
    shellConfig.cloudSignin &&
    openWorkModelsPromoEligible &&
    !modelsPromoHidden &&
    !props.composer?.openWorkModelsEntitled &&
    onFreeStarterModel;

  const organizationPrompts = orgRestrictions.onboardingPrompts;
  const suggestions: HeroSuggestion[] = organizationPrompts !== undefined
    ? organizationPrompts.map((orgPrompt, index) => {
      const card = resolveOrganizationPromptCardContent({
        prompt: orgPrompt,
        description: orgRestrictions.onboardingPromptDescriptions?.[index],
        index,
      });
      return { title: card.title, description: card.description, prompt: card.selectionPrompt };
    })
    : buildDefaultSuggestions();

  const submit = (resolvedPrompt: string, attachments: ComposerAttachment[]) => {
    const trimmedPrompt = resolvedPrompt.trim();
    if (!trimmedPrompt || props.busy) return;
    props.onRunTask(trimmedPrompt, attachments);
  };

  const fillPrompt = (value: string) => {
    setPrompt(value);
    window.dispatchEvent(new Event("openwork:focusPrompt"));
  };

  return (
    <div className="mx-auto w-full max-w-[640px] space-y-6 px-4 max-lg:px-4 sm:px-6">
      <div className="space-y-1.5 text-center">
        <h2 className="text-[24px] font-semibold leading-[30px] tracking-[-0.02em] text-foreground">
          {t("session.empty_title")}
        </h2>
        <p className="text-[13px] text-muted-foreground">{t("session.empty_subtitle")}</p>
      </div>

      <NewTaskComposer
        draft={prompt}
        onDraftChange={setPrompt}
        onRunTask={submit}
        busy={props.busy ?? false}
        context={props.composer ?? null}
      />

      {showModelsHint ? (
        <div
          className="flex items-center justify-center gap-2 text-[12px] text-muted-foreground"
          data-testid="openwork-models-hint"
        >
          <span>{t("session.free_starter_model")}</span>
          <button
            type="button"
            className="flex items-center gap-1 font-medium text-blue-10 transition-colors hover:text-blue-11"
            onClick={() => platform.openLink(getOpenWorkModelsActionUrl(denAuth.isSignedIn, "sign-up"))}
          >
            {t("session.frontier_models_cta")}
            <ArrowRight className="size-3" />
          </button>
          <button
            type="button"
            className="flex size-5 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:text-foreground"
            onClick={hideOpenWorkModelsPromo}
            aria-label={t("session.hide_models_hint")}
          >
            <X className="size-3" />
          </button>
        </div>
      ) : null}

      {!showModelsHint && canAddProviders && props.providerCount === 0 && props.onOpenProviderAuth ? (
        <button
          type="button"
          className="flex w-full items-start gap-3 rounded-xl border border-blue-7/50 bg-blue-2/40 p-3.5 text-left transition-colors hover:bg-blue-3/50"
          onClick={props.onOpenProviderAuth}
        >
          <Zap className="mt-0.5 size-4 shrink-0 text-blue-10" />
          <div>
            <div className="text-[13px] font-medium text-foreground">{t("session.connect_provider_title")}</div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">
              {t("session.connect_provider_desc")}
            </div>
          </div>
        </button>
      ) : null}

      <div className="grid gap-2.5 sm:grid-cols-2">
        {suggestions.map((suggestion, index) => {
          const SuggestionIcon = SUGGESTION_ICONS[index % SUGGESTION_ICONS.length] ?? FileText;
          return (
            <button
              key={suggestion.title}
              type="button"
              className="group flex items-start gap-3 rounded-2xl border border-[color:color-mix(in_oklab,var(--amber-9)_16%,var(--border))] bg-[color:color-mix(in_oklab,var(--dls-surface)_94%,var(--amber-3))] p-3.5 text-left transition-[background-color,border-color,box-shadow,transform] duration-150 ease-out hover:-translate-y-px hover:border-[color:color-mix(in_oklab,var(--amber-9)_34%,var(--border))] hover:bg-[color:color-mix(in_oklab,var(--dls-surface)_88%,var(--amber-3))] hover:shadow-[0_10px_24px_-18px_rgba(120,80,10,0.55)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-8/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--dls-surface)] active:translate-y-0 motion-reduce:transform-none motion-reduce:transition-none dark:hover:shadow-[0_12px_26px_-18px_rgba(0,0,0,0.8)]"
              onClick={() => fillPrompt(suggestion.prompt)}
            >
              <span
                aria-hidden="true"
                className="flex size-8 shrink-0 items-center justify-center rounded-[10px] border border-amber-a4 bg-amber-3/60 text-amber-11 transition-colors group-hover:border-amber-a6 group-hover:bg-amber-3 dark:border-amber-a3 dark:bg-amber-4/15 dark:text-amber-9 dark:group-hover:border-amber-a5 dark:group-hover:bg-amber-4/25"
              >
                <SuggestionIcon className="size-4" strokeWidth={1.8} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-foreground">{suggestion.title}</span>
                <span className="mt-0.5 line-clamp-2 block text-[12px] leading-[17px] text-muted-foreground">
                  {suggestion.description}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
