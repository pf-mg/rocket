/** @jsxImportSource react */
import { Bug, ExternalLink, Github, MessageCircle, Scale } from "lucide-react";

import { openDesktopUrl } from "@/app/lib/desktop";
import {
  OPENWORK_GITHUB_URL,
  ROCKET_GITHUB_URL,
  ROCKET_ISSUES_URL,
} from "@/app/lib/rocket-links";
import { t } from "@/i18n";
import { resolveExtensionIconSrc } from "@/react-app/design-system/extension-icon-src";
import { Separator } from "@/components/ui/separator";
import {
  LayoutSectionItem,
  LayoutSectionItemDescription,
  LayoutSectionItemTitle,
  LayoutStack,
} from "../settings-layout";

const projectLinks = [
  {
    key: "repository",
    href: ROCKET_GITHUB_URL,
    labelKey: "about.repository",
    icon: Github,
  },
  {
    key: "issues",
    href: ROCKET_ISSUES_URL,
    labelKey: "about.report_issue",
    icon: Bug,
  },
  {
    key: "origin",
    href: OPENWORK_GITHUB_URL,
    labelKey: "about.origin",
    icon: Github,
  },
] as const;

export type AboutViewProps = {
  appVersion: string | null;
  onSendFeedback: () => void;
};

function normalizeVersion(value: string | null | undefined) {
  const trimmed = String(value ?? "").trim().replace(/^v/i, "");
  return trimmed || null;
}

export function AboutView(props: AboutViewProps) {
  const version = normalizeVersion(props.appVersion);

  return (
    <LayoutStack>
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-dls-border bg-dls-surface p-5">
        <div className="flex size-16 shrink-0 items-center justify-center rounded-2xl border border-dls-border bg-dls-hover">
          <img
            src={resolveExtensionIconSrc("/rocket-mark.svg")}
            alt=""
            aria-hidden="true"
            className="size-10 object-contain dark:hidden"
          />
          <img
            src={resolveExtensionIconSrc("/rocket-mark-dark.svg")}
            alt=""
            aria-hidden="true"
            className="hidden size-10 object-contain dark:block"
          />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <div className="text-lg font-semibold tracking-tight text-dls-text">{t("about.product_name")}</div>
            {version ? (
              <div className="font-mono text-xs text-dls-secondary" data-testid="about-version">
                {t("about.version", { version })}
              </div>
            ) : null}
          </div>
          <p className="text-sm leading-relaxed text-dls-secondary">{t("about.description")}</p>
        </div>
      </div>

      <LayoutSectionItem>
        <LayoutSectionItemTitle>{t("about.links_title")}</LayoutSectionItemTitle>
        <div className="grid gap-2">
          {projectLinks.map((link) => {
            const Icon = link.icon;
            return (
              <a
                key={link.key}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                data-about-link={link.key}
                className="group flex items-center justify-between gap-3 rounded-xl border border-dls-border bg-dls-surface px-4 py-3 text-sm font-medium text-dls-text transition-colors hover:bg-dls-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  void openDesktopUrl(link.href).catch((error) => {
                    console.error("[about] failed to open external URL", error);
                  });
                }}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon className="size-4 shrink-0 text-dls-secondary" aria-hidden="true" />
                  <span className="truncate">{t(link.labelKey)}</span>
                </span>
                <ExternalLink
                  className="size-3.5 shrink-0 text-dls-secondary transition-colors group-hover:text-dls-text"
                  aria-hidden="true"
                />
              </a>
            );
          })}
          <button
            type="button"
            data-about-action="feedback"
            className="group flex items-center justify-between gap-3 rounded-xl border border-dls-border bg-dls-surface px-4 py-3 text-left text-sm font-medium text-dls-text transition-colors hover:bg-dls-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={props.onSendFeedback}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <MessageCircle className="size-4 shrink-0 text-dls-secondary" aria-hidden="true" />
              <span className="truncate">{t("about.feedback")}</span>
            </span>
            <ExternalLink
              className="size-3.5 shrink-0 text-dls-secondary transition-colors group-hover:text-dls-text"
              aria-hidden="true"
            />
          </button>
        </div>
      </LayoutSectionItem>

      <Separator />

      <LayoutSectionItem>
        <LayoutSectionItemTitle>
          <Scale className="size-4 text-dls-secondary" aria-hidden="true" />
          {t("about.license_title")}
        </LayoutSectionItemTitle>
        <LayoutSectionItemDescription>{t("about.license_desc")}</LayoutSectionItemDescription>
      </LayoutSectionItem>
    </LayoutStack>
  );
}
