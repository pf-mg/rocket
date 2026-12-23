/** @jsxImportSource react */
import * as React from "react";
import { ExternalLink, Github } from "lucide-react";

import { openDesktopUrl } from "@/app/lib/desktop";
import { OPENWORK_GITHUB_URL, ROCKET_GITHUB_URL } from "@/app/lib/rocket-links";
import { t } from "@/i18n";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export { OPENWORK_GITHUB_URL, ROCKET_GITHUB_URL } from "@/app/lib/rocket-links";

const originLinks = [
  {
    key: "rocket",
    href: ROCKET_GITHUB_URL,
    labelKey: "brand_origin.rocket_link",
  },
  {
    key: "openwork",
    href: OPENWORK_GITHUB_URL,
    labelKey: "brand_origin.openwork_link",
  },
] as const;

export function BrandOriginPopover() {
  const [open, setOpen] = React.useState(false);

  const openExternal = React.useCallback((url: string) => {
    setOpen(false);
    void openDesktopUrl(url).catch((error) => {
      console.error("[brand-origin] failed to open external URL", error);
    });
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            title={t("brand_origin.trigger_title")}
            aria-label={t("brand_origin.trigger_aria")}
            data-sidebar-brand-origin
            className="mac:titlebar-no-drag mt-[6px] shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[9px] font-semibold uppercase leading-none tracking-[0.08em] text-sidebar-foreground/50 transition-colors hover:text-sidebar-foreground hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("brand_origin.label")}
          </button>
        }
      />
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={8}
        className="w-80 gap-3 p-4"
        data-brand-origin-popover
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="space-y-1.5">
          <div className="text-sm font-semibold">{t("brand_origin.title")}</div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("brand_origin.description")}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          {originLinks.map((link) => (
            <a
              key={link.key}
              href={link.href}
              target="_blank"
              rel="noreferrer"
              data-brand-origin-link={link.key}
              className="group flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openExternal(link.href);
              }}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Github className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t(link.labelKey)}</span>
              </span>
              <ExternalLink
                className="size-3 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                aria-hidden="true"
              />
            </a>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
