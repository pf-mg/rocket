import { legacySessionRoute, workspaceSessionRoute } from "../../shell/workspace-routes";

const SESSION_ROUTE = /^\/(?:session|workspace\/[^/]+\/session)(?:\/|$)/;

export function isSessionTourRoute(pathname: string): boolean {
  return SESSION_ROUTE.test(pathname.toLowerCase());
}

/**
 * Tours rely on the session shell and its sidebar targets. When a tour is
 * started from another screen (Library, Settings, Help), return to the
 * session route first so the tour can open and the pending request is picked
 * up by ProductTour.
 */
export function tourEntryRoute(input: {
  pathname: string;
  workspaceId?: string | null;
  stateSessionId?: string | null;
  rememberedSessionId?: string | null;
}): string | null {
  if (isSessionTourRoute(input.pathname)) return null;
  const workspaceId = input.workspaceId?.trim() ?? "";
  const sessionId = input.stateSessionId?.trim() || input.rememberedSessionId?.trim() || null;
  return workspaceId
    ? workspaceSessionRoute(workspaceId, sessionId)
    : legacySessionRoute(sessionId);
}
