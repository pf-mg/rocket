import { useSyncExternalStore } from "react";

import { PLEIADES_PROVIDER_ID } from "@/app/lib/pleiades";

export type ProductTourId =
  | "essential"
  | "create_workspace"
  | "start_session"
  | "external_providers"
  | "ollama"
  | "pleiades"
  | "documents"
  | "prompts"
  | "rag"
  | "browser";

export type ProductTourContext = {
  workspaceId?: string | null;
};

export type HelpProgress = {
  tourSeen: boolean;
  toursSeen: Record<string, boolean>;
  checklistDismissed: boolean;
  checklistDone: Record<string, boolean>;
};

export const HELP_PROGRESS_STORAGE_KEY = "rocket.help.progress.v1";
export const OPEN_PRODUCT_TOUR_EVENT = "rocket:open-product-tour";
const TOUR_REQUEST_STORAGE_KEY = "rocket.help.tour.pending";
const TOUR_CONTEXT_STORAGE_KEY = "rocket.help.tour.context";
const TOUR_IDS: ProductTourId[] = [
  "essential",
  "create_workspace",
  "start_session",
  "external_providers",
  "ollama",
  "pleiades",
  "documents",
  "prompts",
  "rag",
  "browser",
];

const PROVIDER_CHECKLIST_ITEMS = [
  { itemId: "ollama", providerId: "ollama" },
  { itemId: "pleiades", providerId: PLEIADES_PROVIDER_ID },
] as const;

const TOUR_CHECKLIST_ITEMS: Partial<Record<ProductTourId, string>> = {
  create_workspace: "create_workspace",
  start_session: "start_session",
  external_providers: "external_providers",
  ollama: "ollama",
  pleiades: "pleiades",
  documents: "templates",
  prompts: "prompts",
  rag: "rag",
  browser: "browser",
};

const DEFAULT_PROGRESS: HelpProgress = {
  tourSeen: false,
  toursSeen: {},
  checklistDismissed: false,
  checklistDone: {},
};

const listeners = new Set<() => void>();
let cachedProgress: HelpProgress | null = null;
let pendingTourMemory: ProductTourId | null = null;
let pendingTourContextMemory: ProductTourContext = {};

function normalizeTourContext(context?: ProductTourContext): ProductTourContext {
  const workspaceId = typeof context?.workspaceId === "string" ? context.workspaceId.trim() : "";
  return workspaceId ? { workspaceId } : {};
}

function isTourId(value: unknown): value is ProductTourId {
  return typeof value === "string" && (TOUR_IDS as string[]).includes(value);
}

function readStorage(): HelpProgress {
  if (typeof window === "undefined") return DEFAULT_PROGRESS;
  try {
    const raw = window.localStorage.getItem(HELP_PROGRESS_STORAGE_KEY);
    if (!raw) return DEFAULT_PROGRESS;
    const parsed = JSON.parse(raw) as Partial<HelpProgress>;
    const toursSeen = parsed.toursSeen && typeof parsed.toursSeen === "object"
      ? Object.fromEntries(Object.entries(parsed.toursSeen).filter(([, value]) => value === true))
      : {};
    if (parsed.tourSeen === true && !toursSeen.essential) toursSeen.essential = true;
    return {
      tourSeen: parsed.tourSeen === true || toursSeen.essential === true,
      toursSeen,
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
    toursSeen: Object.fromEntries(
      Object.entries(proposed.toursSeen).filter(([, value]) => value === true),
    ),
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

export function requestProductTour(
  tourId: ProductTourId = "essential",
  context: ProductTourContext = {},
): void {
  const normalizedContext = normalizeTourContext(context);
  pendingTourMemory = tourId;
  pendingTourContextMemory = normalizedContext;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(TOUR_REQUEST_STORAGE_KEY, tourId);
      window.localStorage.setItem(TOUR_CONTEXT_STORAGE_KEY, JSON.stringify(normalizedContext));
    } catch {
      // Memory flag still covers the mounted tour.
    }
    window.dispatchEvent(new CustomEvent(OPEN_PRODUCT_TOUR_EVENT, {
      detail: { tourId, context: normalizedContext },
    }));
  }
}

export function pendingProductTourId(): ProductTourId | null {
  if (pendingTourMemory) return pendingTourMemory;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(TOUR_REQUEST_STORAGE_KEY);
    if (isTourId(raw)) return raw;
    return raw === "1" ? "essential" : null;
  } catch {
    return null;
  }
}

export function pendingProductTourContext(): ProductTourContext {
  if (pendingTourContextMemory.workspaceId) return pendingTourContextMemory;
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TOUR_CONTEXT_STORAGE_KEY);
    if (!raw) return {};
    return normalizeTourContext(JSON.parse(raw) as ProductTourContext);
  } catch {
    return {};
  }
}

export function hasProductTourRequest(): boolean {
  return pendingProductTourId() !== null;
}

export function clearProductTourRequest(): void {
  pendingTourMemory = null;
  pendingTourContextMemory = {};
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TOUR_REQUEST_STORAGE_KEY);
    window.localStorage.removeItem(TOUR_CONTEXT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function markChecklistItemsDone(itemIds: readonly string[]): void {
  const normalized = itemIds.map((id) => id.trim()).filter(Boolean);
  if (normalized.length === 0) return;
  setHelpProgress((current) => {
    const checklistDone = { ...current.checklistDone };
    let changed = false;
    for (const id of normalized) {
      if (checklistDone[id] === true) continue;
      checklistDone[id] = true;
      changed = true;
    }
    return changed ? { ...current, checklistDone } : current;
  });
}

export function checklistItemsForConnectedProviders(
  connectedProviderIds: readonly string[],
  checklistDone: Record<string, boolean>,
): string[] {
  const connected = new Set(connectedProviderIds);
  return PROVIDER_CHECKLIST_ITEMS
    .filter(({ itemId, providerId }) => connected.has(providerId) && checklistDone[itemId] !== true)
    .map(({ itemId }) => itemId);
}

export function markChecklistItemForTour(tourId: ProductTourId): void {
  const itemId = TOUR_CHECKLIST_ITEMS[tourId];
  if (itemId) markChecklistItemsDone([itemId]);
}

export function markProductTourSeen(tourId: ProductTourId = "essential"): void {
  setHelpProgress((current) => {
    if (current.toursSeen[tourId] === true) return current;
    return {
      ...current,
      tourSeen: tourId === "essential" ? true : current.tourSeen,
      toursSeen: { ...current.toursSeen, [tourId]: true },
    };
  });
}

export function clearHelpProgress(): void {
  cachedProgress = DEFAULT_PROGRESS;
  pendingTourMemory = null;
  pendingTourContextMemory = {};
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(HELP_PROGRESS_STORAGE_KEY);
      window.localStorage.removeItem(TOUR_REQUEST_STORAGE_KEY);
      window.localStorage.removeItem(TOUR_CONTEXT_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  emit();
}
