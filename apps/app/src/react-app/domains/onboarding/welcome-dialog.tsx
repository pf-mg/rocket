/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { t } from "../../../i18n";
import { resolveExtensionIconSrc } from "../../design-system/extension-icon-src";
import { useShellConfig } from "../../shell/shell-config";
import { markProductTourSeen } from "../help/help-progress";
import { hasSeenWelcomeDialog, markWelcomeDialogSeen } from "./welcome-dialog-state";

const SESSION_ROUTE = /^\/(?:session|workspace\/[^/]+\/session)(?:\/|$)/;

export function WelcomeDialog() {
  const location = useLocation();
  const { config: shellConfig } = useShellConfig();
  const [open, setOpen] = useState(() => !hasSeenWelcomeDialog());
  const onSessionRoute = SESSION_ROUTE.test(location.pathname.toLowerCase());
  const visible = open && onSessionRoute && !shellConfig.cloudSignin;

  useEffect(() => {
    if (visible) markWelcomeDialogSeen();
  }, [visible]);

  useEffect(() => {
    if (!visible || typeof window === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [visible]);

  if (!visible || typeof document === "undefined") return null;

  const dismiss = (skipTour = false) => {
    markWelcomeDialogSeen();
    if (skipTour) markProductTourSeen("essential");
    setOpen(false);
  };

  return createPortal(
    <div
      data-rocket-welcome-dialog="open"
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rocket-welcome-dialog-title"
      aria-describedby="rocket-welcome-dialog-body"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div className="relative w-[min(520px,calc(100vw-32px))] rounded-3xl border border-border bg-background p-6 text-foreground shadow-2xl sm:p-8">
        <button
          type="button"
          className="absolute right-4 top-4 flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={t("common.close")}
          onClick={() => setOpen(false)}
        >
          <X className="size-4" />
        </button>

        <div className="flex items-center gap-2.5">
          <img
            src={resolveExtensionIconSrc("/rocket-mark.svg")}
            alt=""
            width={30}
            height={30}
            className="shrink-0 dark:hidden"
            aria-hidden="true"
          />
          <img
            src={resolveExtensionIconSrc("/rocket-mark-dark.svg")}
            alt=""
            width={30}
            height={30}
            className="hidden shrink-0 dark:block"
            aria-hidden="true"
          />
          <span className="text-sm font-semibold tracking-tight">Rocket</span>
        </div>

        <h2
          id="rocket-welcome-dialog-title"
          className="mt-6 text-2xl font-semibold tracking-[-0.03em] text-foreground sm:text-[28px]"
        >
          {t("welcome_dialog.title")}
        </h2>
        <p
          id="rocket-welcome-dialog-body"
          className="mt-3 text-sm leading-relaxed text-muted-foreground"
        >
          {t("welcome_dialog.body")}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground/80">
          {t("welcome_dialog.hint")}
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => dismiss(true)}>
            {t("welcome_dialog.skip_tour")}
          </Button>
          <Button type="button" size="sm" autoFocus onClick={() => dismiss(false)}>
            {t("welcome_dialog.start")}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
