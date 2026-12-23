/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import { t } from "@/i18n";
import {
  getInitialThemeMode,
  setThemeMode,
  subscribeToTheme,
  type ThemeMode,
} from "@/app/theme";
import { cn } from "@/lib/utils";

type ThemeOption = {
  value: ThemeMode;
  icon: LucideIcon;
  labelKey: string;
};

const THEME_OPTIONS: readonly ThemeOption[] = [
  { value: "system", icon: Monitor, labelKey: "settings.theme_system" },
  { value: "light", icon: Sun, labelKey: "settings.theme_light" },
  { value: "dark", icon: Moon, labelKey: "settings.theme_dark" },
];

/**
 * Compact macOS-style segmented control for the theme preference. It mirrors
 * the same storage and native-theme sync used by Settings → Appearance.
 */
export function ThemeModeToggle({ className }: { className?: string }) {
  const [mode, setMode] = useState<ThemeMode>(getInitialThemeMode);

  useEffect(() => subscribeToTheme(() => setMode(getInitialThemeMode())), []);

  return (
    <div
      role="group"
      aria-label={t("settings.theme_title")}
      className={cn(
        "inline-flex items-center rounded-full border border-border/70 bg-muted/65 p-0.5",
        className,
      )}
    >
      {THEME_OPTIONS.map((option) => {
        const Icon = option.icon;
        const active = mode === option.value;
        const label = t(option.labelKey);
        return (
          <button
            key={option.value}
            type="button"
            aria-label={`${t("settings.theme_title")}: ${label}`}
            aria-pressed={active}
            title={label}
            data-theme-option={option.value}
            onClick={() => setThemeMode(option.value)}
            className={cn(
              "flex size-6 items-center justify-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-7/60",
              active
                ? "bg-[var(--dls-surface)] text-foreground shadow-[0_1px_2px_rgba(60,44,22,0.16)] ring-1 ring-border/70 dark:shadow-[0_1px_2px_rgba(0,0,0,0.5)] dark:ring-white/10"
                : "text-gray-10 hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
