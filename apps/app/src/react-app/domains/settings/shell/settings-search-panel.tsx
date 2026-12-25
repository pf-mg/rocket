/** @jsxImportSource react */
import * as React from "react";
import { Search, X } from "lucide-react";

import { isDesktopRuntime, isElectronRuntime, isMacPlatform } from "@/app/utils";
import { readDesktopDistributionInfo } from "@/app/lib/desktop";
import type { SettingsTab } from "@/app/types";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { SidebarGroup, SidebarGroupContent } from "@/components/ui/sidebar";
import { t } from "@/i18n";
import { useDesktopConfig } from "../../cloud/desktop-config-provider";
import { usePlatform } from "../../../kernel/platform";
import {
  findSettingsSearchAnchor,
  type SettingsSearchRequirement,
  type SettingsSearchResult,
  type SettingsSearchTarget,
} from "../settings-search";

/** Which conditional options this installation actually renders. */
export function useSettingsSearchRequirements(): ReadonlySet<SettingsSearchRequirement> {
  const platform = usePlatform();
  const desktopConfig = useDesktopConfig();
  const met = new Set<SettingsSearchRequirement>();
  if (isDesktopRuntime()) met.add("desktop");
  if (isElectronRuntime()) met.add("electron");
  if (platform.capabilities.localRuntimeControl) met.add("local-runtime");
  if (isDesktopRuntime() && !isMacPlatform()) met.add("native-menu-bar");
  if (
    isElectronRuntime()
    && isMacPlatform()
    && readDesktopDistributionInfo().flavor === "public"
    && desktopConfig.config.allowAlphaUpdates !== false
  ) {
    met.add("alpha-channel");
  }
  return met;
}

export function SettingsSearchInput(props: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  return (
    <InputGroup className="h-8">
      <InputGroupAddon align="inline-start">
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        ref={inputRef}
        value={props.value}
        placeholder={t("settings.search_placeholder")}
        aria-label={t("settings.search_placeholder")}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            props.onSubmit();
          } else if (event.key === "Escape" && props.value) {
            event.preventDefault();
            event.stopPropagation();
            props.onChange("");
          }
        }}
      />
      {props.value ? (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            aria-label={t("settings.search_clear")}
            title={t("settings.search_clear")}
            onClick={() => {
              props.onChange("");
              inputRef.current?.focus();
            }}
          >
            <X aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}

export function SettingsSearchResults(props: {
  results: SettingsSearchResult[];
  selectedId: string | null;
  getIcon: (tab: SettingsTab) => React.ComponentType<{ className?: string }>;
  onSelect: (result: SettingsSearchResult) => void;
}) {
  return (
    <SidebarGroup>
      <div role="status" className="px-3 pb-2 text-xs text-muted-foreground">
        {props.results.length > 0
          ? t("settings.search_results", { count: props.results.length })
          : t("settings.search_empty")}
      </div>
      <SidebarGroupContent>
        <ul className="flex flex-col gap-0.5">
          {props.results.map((result) => {
            const Icon = props.getIcon(result.tab);
            return (
              <li key={result.id}>
                <button
                  type="button"
                  data-settings-search-result={result.id}
                  aria-current={props.selectedId === result.id ? "true" : undefined}
                  className="flex w-full items-start gap-2 rounded-xl px-3 py-2 text-left outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-[current=true]:bg-sidebar-accent"
                  onClick={() => props.onSelect(result)}
                >
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm leading-snug break-words">{result.title}</span>
                    {result.breadcrumb ? (
                      <span className="text-xs leading-snug text-muted-foreground">{result.breadcrumb}</span>
                    ) : null}
                    {result.excerpt ? (
                      <span className="line-clamp-2 text-xs leading-snug text-muted-foreground/80">
                        {result.excerpt}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

const REVEAL_TIMEOUT_MS = 4000;
const SECTION_FALLBACK_MS = 1200;

function highlight(element: HTMLElement) {
  const row = element.closest<HTMLElement>("[data-slot=settings-header]") ?? element;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  row.scrollIntoView({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
  const ring = "0 0 0 8px color-mix(in srgb, var(--ring) 30%, transparent)";
  row.animate(
    [
      { boxShadow: ring, borderRadius: "8px" },
      { boxShadow: ring, borderRadius: "8px", offset: 0.7 },
      { boxShadow: "0 0 0 8px transparent", borderRadius: "8px" },
    ],
    { duration: 2400 },
  );
}

/**
 * Scrolls to the option picked in the search. Pages load data after they mount,
 * so the option is retried for a few seconds before giving up.
 */
export function useRevealSettingsSearchTarget(
  contentRef: React.RefObject<HTMLElement | null>,
  target: SettingsSearchTarget | null,
  activeTab: SettingsTab,
) {
  React.useEffect(() => {
    if (!target || target.tab !== activeTab || target.anchors.length === 0) return;
    const startedAt = Date.now();
    const attempt = () => {
      const root = contentRef.current;
      if (!root) return false;
      const elapsed = Date.now() - startedAt;
      const anchors = elapsed < SECTION_FALLBACK_MS ? target.anchors.slice(0, 1) : target.anchors;
      const element = findSettingsSearchAnchor(root, anchors);
      if (element) highlight(element);
      return element !== null || elapsed > REVEAL_TIMEOUT_MS;
    };
    // Starts on the next tick so a page change paints first.
    const timer = window.setInterval(() => {
      if (attempt()) window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [activeTab, contentRef, target]);
}
