/**
 * Template Studio uses a real OpenCode child session, because the engine
 * rejects a parentID that does not exist. The anchor and the child titles are
 * stable enough to keep both out of the normal session surfaces.
 */
export const TEMPLATE_STUDIO_ANCHOR_TITLE = "OpenWork Template Studio";
export const TEMPLATE_STUDIO_SESSION_PREFIX = "OpenWork Template Studio:";

export function isTemplateStudioSessionTitle(title: string | null | undefined): boolean {
  const value = String(title ?? "").trim();
  return value === TEMPLATE_STUDIO_ANCHOR_TITLE || value.startsWith(TEMPLATE_STUDIO_SESSION_PREFIX);
}
