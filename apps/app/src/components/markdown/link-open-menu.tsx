/** @jsxImportSource react */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Monitor } from "lucide-react";

import { t } from "@/i18n";

type LinkOpenMenuProps = {
  url: string;
  anchorRect: DOMRect;
  canOpenInRocket: boolean;
  onOpenInRocket: () => void;
  onOpenInBrowser: () => void;
  onHoverChange: (hovering: boolean) => void;
  onClose: () => void;
};

const MENU_WIDTH = 288;
const MENU_HEIGHT = 132;

export function LinkOpenMenu({
  url,
  anchorRect,
  canOpenInRocket,
  onOpenInRocket,
  onOpenInBrowser,
  onHoverChange,
  onClose,
}: LinkOpenMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    function handleViewportChange() {
      onClose();
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
    };
  }, [onClose]);

  const viewportWidth = typeof window === "undefined" ? MENU_WIDTH : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? MENU_HEIGHT : window.innerHeight;
  const left = Math.max(8, Math.min(anchorRect.left, viewportWidth - MENU_WIDTH - 8));
  const top = Math.max(8, Math.min(anchorRect.bottom + 4, viewportHeight - MENU_HEIGHT - 8));

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      onMouseEnter={() => onHoverChange(true)}
      onMouseLeave={() => onHoverChange(false)}
      className="fixed z-50 w-72 rounded-lg border border-border bg-popover/95 p-1 shadow-lg backdrop-blur-xl"
      style={{ top, left }}
    >
      <div className="truncate px-3 py-1.5 text-xs text-muted-foreground" title={url}>
        {url}
      </div>
      <div className="my-1 h-px bg-foreground/5" />
      {canOpenInRocket ? (
        <button
          type="button"
          role="menuitem"
          onClick={onOpenInRocket}
          className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-foreground/10"
        >
          <Monitor className="size-4 shrink-0" />
          {t("chat.open_link_in_rocket")}
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        onClick={onOpenInBrowser}
        className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-foreground/10"
      >
        <ExternalLink className="size-4 shrink-0" />
        {t("chat.open_link_in_default_browser")}
      </button>
    </div>,
    document.body,
  );
}
