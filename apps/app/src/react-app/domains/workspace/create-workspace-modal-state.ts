import type { SetStateAction } from "react";

import { folderNameFromPath } from "../../shell/route-workspaces";
import type { CreateWorkspaceScreen } from "./types";

export type CreateWorkspaceLocalState = {
  screen: CreateWorkspaceScreen;
  selectedFolder: string | null;
  /** null until the user edits the field, so the suggestion follows the folder. */
  workspaceName: string | null;
  pickingFolder: boolean;
  showProgressDetails: boolean;
  now: number;
  projectLabel: string;
  remoteUrl: string;
  remoteToken: string;
  remoteDisplayName: string;
  remoteTokenVisible: boolean;
};

type CreateWorkspaceLocalAction<K extends keyof CreateWorkspaceLocalState = keyof CreateWorkspaceLocalState> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic key dispatch requires any
  | { type: "set"; key: K; value: SetStateAction<any> }
  | { type: "reset" };

export function createInitialWorkspaceLocalState(): CreateWorkspaceLocalState {
  return {
    screen: "chooser",
    selectedFolder: null,
    workspaceName: null,
    pickingFolder: false,
    showProgressDetails: false,
    now: Date.now(),
    projectLabel: "",
    remoteUrl: "",
    remoteToken: "",
    remoteDisplayName: "",
    remoteTokenVisible: false,
  };
}

/** Folder name suggested for a workspace; empty while no folder is selected. */
export function suggestedWorkspaceName(folder: string | null): string {
  return folder?.trim() ? folderNameFromPath(folder) : "";
}

/** Picking a folder keeps a typed name but lets a blank field take the new suggestion. */
export function workspaceNameAfterFolderPick(name: string | null): string | null {
  return name?.trim() ? name : null;
}

export function shouldTickWorkspaceElapsedClock(input: {
  open: boolean;
  submitting: boolean;
  startedAt: number | null | undefined;
}): boolean {
  return input.open && input.submitting && typeof input.startedAt === "number";
}

export function createWorkspaceLocalReducer(
  state: CreateWorkspaceLocalState,
  action: CreateWorkspaceLocalAction,
): CreateWorkspaceLocalState {
  if (action.type === "reset") return createInitialWorkspaceLocalState();
  const current = state[action.key];
  const next =
    typeof action.value === "function"
      ? (action.value as (value: typeof current) => typeof current)(current)
      : action.value;
  if (Object.is(current, next)) return state;
  return { ...state, [action.key]: next };
}
