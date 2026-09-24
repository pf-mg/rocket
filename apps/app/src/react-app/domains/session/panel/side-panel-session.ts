import type { SidePanelItem } from "../../../shell/ui-state-store";
import type { PanelTabType } from "./panel-tab-store";

export const NO_SESSION_SIDE_PANEL_KEY = "__openwork_no_session__";

export function getSidePanelSessionKey(sessionId: string | null) {
  if (!sessionId?.trim()) {
    return NO_SESSION_SIDE_PANEL_KEY;
  }

  return sessionId;
}

export type PanelOpenedResolution =
  | { action: "open-owner"; sessionKey: string }
  | { action: "open-current" }
  | { action: "ignore" };

/**
 * Decides what a native `panel-opened` event should do. Main fires it on
 * every main-frame navigation — not just when a tab is created — so blindly
 * opening the panel would yank the user back from Library/Files/artifacts
 * while the agent keeps browsing. Only auto-open when this conversation has
 * no panel open; a background conversation just marks its own panel open so
 * its tabs are waiting when the user switches to it.
 */
export function resolvePanelOpened(
  ownerSessionId: string | null | undefined,
  sessionKey: string,
  currentPanel: SidePanelItem | null,
): PanelOpenedResolution {
  const ownerKey = getSidePanelSessionKey(ownerSessionId ?? null);

  if (ownerKey !== sessionKey) {
    return { action: "open-owner", sessionKey: ownerKey };
  }

  if (currentPanel !== null) {
    return { action: "ignore" };
  }

  return { action: "open-current" };
}

export type PanelRailHighlight = {
  browser: boolean;
  files: boolean;
};

/**
 * Which rail icon reads as active. Browser and Files share the "panel"
 * side-panel value, so highlight follows the visible content instead: a
 * browser tab lights the browser icon, anything else (artifact tab or the
 * pinned workspace file browser) lights the files icon. Only one is ever
 * blue.
 */
export function resolvePanelRailHighlight(
  activeSidePanel: SidePanelItem | null,
  activeTabType: PanelTabType | null,
  filesOnly = false,
): PanelRailHighlight {
  if (activeSidePanel !== "panel") {
    return { browser: false, files: false };
  }

  if (!filesOnly && activeTabType === "browser") {
    return { browser: true, files: false };
  }

  return { browser: false, files: true };
}
