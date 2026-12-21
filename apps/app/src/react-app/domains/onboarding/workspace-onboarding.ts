import { requestProductTour, setHelpProgress } from "../help/help-progress";

/**
 * Runs the handoff between creating the first workspace and the guided help:
 * the checklist records that the workspace exists and the essential tour is
 * requested explicitly, with the workspace id, instead of relying only on the
 * auto-start polling in ProductTour.
 */
export function markWorkspaceCreatedForOnboarding(workspaceId?: string | null): void {
  setHelpProgress((current) => ({
    ...current,
    checklistDone: { ...current.checklistDone, create_workspace: true },
  }));
  requestProductTour("essential", { workspaceId: workspaceId?.trim() || undefined });
}
