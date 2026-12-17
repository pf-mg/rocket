import { useSyncExternalStore } from "react";

export type HelpProgress = {
  tourSeen: boolean;
  checklistDismissed: boolean;
  checklistDone: Record<string, boolean>;
};

export const HELP_PROGRESS_STORAGE_KEY = "rocket.help.progress.v1";
export const OPEN_PRODUCT_TOUR_EVENT = "rocket:open-product-tour";
const TOUR_REQUEST_STORAGE_KEY = "rocket.help.tour.pending";

const DEFAULT_PROGRESS: HelpProgress = {
  tourSeen: false,
  checklistDismissed: false,
  checklistDone: {},
};

const listeners = new Set<() => void>();
let cachedProgress: HelpProgress | null = null;
let pendingTourMemory = false;

function readStorage(): HelpProgress {
  if (typeof window === "undefined") return DEFAULT_PROGRESS;
  try {
    const raw = window.localStorage.getItem(HELP_PROGRESS_STORAGE_KEY);
    if (!raw) return DEFAULT_PROGRESS;
    const parsed = JSON.parse(raw) as Partial<HelpProgress>;
    return {
      tourSeen: parsed.tourSeen === true,
      checklistDismissed: parsed.checklistDismissed === true,
      checklistDone: parsed.checklistDone && typeof parsed.checklistDone === "object"
        ? Object.fromEntries(
            Object.entries(parsed.checklistDone).filter(([, value]) => value === true),
          )
        : {},
    };
  } catch {
    return DEFAULT_PROGRESS;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function getHelpProgress(): HelpProgress {
  if (!cachedProgress) cachedProgress = readStorage();
  return cachedProgress;
}

export function setHelpProgress(updater: (current: HelpProgress) => HelpProgress): void {
  const proposed = updater(getHelpProgress());
  const next: HelpProgress = {
    ...proposed,
    checklistDone: Object.fromEntries(
      Object.entries(proposed.checklistDone).filter(([, value]) => value === true),
    ),
  };
  cachedProgress = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(HELP_PROGRESS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Progress is a convenience; ignore unavailable storage.
    }
  }
  emit();
}

export function subscribeHelpProgress(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHelpProgress(): HelpProgress {
  return useSyncExternalStore(subscribeHelpProgress, getHelpProgress, () => DEFAULT_PROGRESS);
}

export function requestProductTour(): void {
  pendingTourMemory = true;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(TOUR_REQUEST_STORAGE_KEY, "1");
    } catch {
      // Memory flag still covers the mounted tour.
    }
    window.dispatchEvent(new Event(OPEN_PRODUCT_TOUR_EVENT));
  }
}

export function hasProductTourRequest(): boolean {
  if (pendingTourMemory) return true;
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(TOUR_REQUEST_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function clearProductTourRequest(): void {
  pendingTourMemory = false;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TOUR_REQUEST_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function markProductTourSeen(): void {
  setHelpProgress((current) => current.tourSeen ? current : { ...current, tourSeen: true });
}

export function clearHelpProgress(): void {
  cachedProgress = DEFAULT_PROGRESS;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(HELP_PROGRESS_STORAGE_KEY);
      window.localStorage.removeItem(TOUR_REQUEST_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  emit();
}
