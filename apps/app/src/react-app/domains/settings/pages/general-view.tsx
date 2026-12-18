/** @jsxImportSource react */
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  Cloud,
  Cog,
  FolderLock,
  Info,
  LifeBuoy,
  MessageCircle,
  Paintbrush,
  Puzzle,
  RefreshCcw,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";

import { t } from "../../../../i18n";
import { useShellConfig } from "../../../shell/shell-config";
import type { SettingsTab } from "../../../../app/types";
import { Button } from "@/components/ui/button";

export type GeneralSettingsViewProps = {
  onNavigateTab: (tab: SettingsTab) => void;
  developerMode: boolean;
  onSendFeedback: () => void;
  onJoinDiscord: () => void;
  onReportIssue: () => void;
};

type SettingsCardDefinition = { tab: SettingsTab; icon: typeof Sparkles } & (
  | { title: string; desc: string }
  | { titleKey: string; descKey: string }
);

const workspaceCards: SettingsCardDefinition[] = [
  { tab: "workspace", icon: Cog, titleKey: "settings.tab_workspace", descKey: "settings.tab_description_workspace" },
  { tab: "preferences", icon: Cog, titleKey: "settings.overview_preferences_title", descKey: "settings.overview_preferences_desc" },
  { tab: "permissions", icon: FolderLock, titleKey: "settings.overview_permissions_title", descKey: "settings.overview_permissions_desc" },
  { tab: "extensions", icon: Puzzle, titleKey: "settings.tab_extensions", descKey: "settings.tab_description_extensions" },
  { tab: "advanced", icon: Wrench, titleKey: "settings.overview_advanced_title", descKey: "settings.overview_advanced_desc" },
];

const globalCards: SettingsCardDefinition[] = [
  { tab: "ai", icon: Sparkles, titleKey: "settings.overview_ai_title", descKey: "settings.overview_ai_desc" },
  { tab: "prompts", icon: Bookmark, titleKey: "settings.overview_prompts_title", descKey: "settings.overview_prompts_desc" },
  { tab: "cloud-account", icon: Cloud, titleKey: "settings.overview_cloud_title", descKey: "settings.overview_cloud_desc" },
  { tab: "appearance", icon: Paintbrush, titleKey: "settings.overview_appearance_title", descKey: "settings.overview_appearance_desc" },
  { tab: "environment", icon: Terminal, titleKey: "settings.overview_environment_title", descKey: "settings.overview_environment_desc" },
  { tab: "updates", icon: RefreshCcw, titleKey: "settings.overview_updates_title", descKey: "settings.overview_updates_desc" },
  { tab: "about", icon: Info, titleKey: "settings.overview_about_title", descKey: "settings.overview_about_desc" },
];

function cardTitle(card: SettingsCardDefinition) {
  return "titleKey" in card ? t(card.titleKey) : card.title;
}

function cardDescription(card: SettingsCardDefinition) {
  return "descKey" in card ? t(card.descKey) : card.desc;
}

function SettingsCard(props: {
  icon: typeof Sparkles;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="flex items-center gap-3 rounded-2xl border border-dls-border bg-dls-surface p-4 text-left transition-colors hover:bg-dls-hover"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-dls-border bg-dls-hover">
        <props.icon size={16} className="text-dls-secondary" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-dls-text">{props.title}</div>
        <div className="text-[11px] text-dls-secondary">{props.desc}</div>
      </div>
      <ArrowRight size={14} className="shrink-0 text-dls-secondary" />
    </button>
  );
}

export function GeneralSettingsView(props: GeneralSettingsViewProps) {
  const { config: shellConfig } = useShellConfig();
  // Rocket local-first hides the Cloud card; the route stays reachable
  // directly (same pattern as the developer-gated Debug tab).
  const visibleGlobalCards = shellConfig.cloudSignin
    ? globalCards
    : globalCards.filter((card) => card.tab !== "cloud-account");
  return (
    <div className="w-full max-w-3xl space-y-8">
      {/* Workspace settings */}
      <div className="space-y-3">
        <div className="text-[11px] font-semibold uppercase tracking-[0.15em] text-dls-secondary">
          {t("settings.group_workspace")}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {workspaceCards.map((card) => (
            <SettingsCard
              key={card.tab}
              icon={card.icon}
              title={cardTitle(card)}
              desc={cardDescription(card)}
              onClick={() => props.onNavigateTab(card.tab)}
            />
          ))}
        </div>
      </div>

      {/* Global settings */}
      <div className="space-y-3">
        <div className="text-[11px] font-semibold uppercase tracking-[0.15em] text-dls-secondary">
          {t("settings.group_global")}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {visibleGlobalCards.map((card) => (
            <SettingsCard
              key={card.tab}
              icon={card.icon}
              title={cardTitle(card)}
              desc={cardDescription(card)}
              onClick={() => props.onNavigateTab(card.tab)}
            />
          ))}
        </div>
      </div>

      {/* Feedback (hidden in the Rocket profile: links point outward) */}
      {shellConfig.feedbackButton ? (
      <div className="space-y-3">
        <div className="text-[11px] font-semibold uppercase tracking-[0.15em] text-dls-secondary">
          {t("settings.group_help")}
        </div>
        <div className="rounded-2xl border border-dls-border bg-dls-surface p-4">
          <div className="space-y-3">
            <div>
              <div className="flex items-center gap-2">
                <LifeBuoy size={14} className="text-dls-secondary" />
                <div className="text-[13px] font-medium text-dls-text">{t("settings.feedback_title")}</div>
              </div>
              <div className="mt-1 max-w-[58ch] text-[11px] text-dls-secondary">{t("settings.feedback_desc")}</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={props.onSendFeedback}
              >
                <MessageCircle size={12} />
                {t("settings.send_feedback")}
                <ArrowUpRight size={11} />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={props.onJoinDiscord}
              >
                {t("quick_start.open_help")}
                <ArrowUpRight size={11} />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={props.onReportIssue}
              >
                {t("settings.report_issue")}
                <ArrowUpRight size={11} />
              </Button>
            </div>
          </div>
        </div>
      </div>
      ) : null}
    </div>
  );
}
