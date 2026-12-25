import { create } from "zustand";

import type { SpreadsheetSheet } from "./artifact-spreadsheet-model";

export type SpreadsheetDraft = {
  sheets: SpreadsheetSheet[];
  /** The file's sheets when the edits began, to notice that it changed meanwhile. */
  base: SpreadsheetSheet[];
};

type SpreadsheetDraftStore = {
  drafts: Record<string, SpreadsheetDraft>;
  setDraft: (key: string, draft: SpreadsheetDraft) => void;
  discardDrafts: (keys: string[]) => void;
};

/**
 * Unsaved spreadsheet edits, kept outside the editor because only the visible
 * tab is mounted. A draft exists exactly while a file has unsaved edits. Kept
 * in memory only.
 */
export const useSpreadsheetDrafts = create<SpreadsheetDraftStore>()((set) => ({
  drafts: {},
  setDraft: (key, draft) => set((state) => ({ drafts: { ...state.drafts, [key]: draft } })),
  discardDrafts: (keys) => set((state) => {
    if (!keys.some((key) => key in state.drafts)) return state;
    return { drafts: Object.fromEntries(Object.entries(state.drafts).filter(([key]) => !keys.includes(key))) };
  }),
}));

export function spreadsheetDraftKey(workspaceId: string, targetId: string) {
  return `${workspaceId}\n${targetId}`;
}

export function sameSheets(left: SpreadsheetSheet[], right: SpreadsheetSheet[]) {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

const savedVersions = new Map<string, { openedAt: number | null; savedAt: number | null }>();

/**
 * A tab keeps the modification time its file had when it was opened. After a
 * save from here, reopening the tab must use the saved time instead, or the
 * server would refuse the next save as a conflict with our own.
 */
export function rememberSavedVersion(key: string, openedAt: number | null, savedAt: number | null) {
  savedVersions.set(key, { openedAt, savedAt });
}

export function knownFileVersion(key: string, openedAt: number | null) {
  const saved = savedVersions.get(key);
  return saved && saved.openedAt === openedAt ? saved.savedAt : openedAt;
}
