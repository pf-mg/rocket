import type { OpenworkServerClient } from "@/app/lib/openwork-server";

import { isCollectibleArtifactTarget, resolveLocalTargetPath, type OpenTarget } from "./open-target";

type ArtifactTargetResolver = Pick<OpenworkServerClient, "resolveArtifacts">;

export function isWorkspaceContainedArtifactTarget(target: OpenTarget) {
  if (!isCollectibleArtifactTarget(target)) return false;

  const normalized = target.value.trim().replace(/[\\]+/g, "/");
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)) return false;

  return normalized.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

export type LocalFileOpenPlan = { action: "open" | "reveal" | "blocked"; path: string };

/**
 * Decide whether the operating system handles a file, or null when the file
 * belongs in the panel. The workspace server only resolves files inside the
 * workspace, so files elsewhere on the computer must not depend on it.
 */
export function planLocalFileOpen(
  workspaceRoot: string,
  target: OpenTarget,
  options: { external?: boolean; reveal?: boolean } = {},
): LocalFileOpenPlan | null {
  const { path, outsideWorkspace } = resolveLocalTargetPath(workspaceRoot, target.value);
  if (!options.external && !outsideWorkspace) return null;
  // Opening a network path would contact a host chosen by the message.
  if (!path || (outsideWorkspace && path.startsWith("//"))) return { action: "blocked", path };
  if (options.reveal) return { action: "reveal", path };
  // A plain click must not run a script or program the message points at.
  const mayExecute = target.preview === "external" || target.preview === "code";
  return { action: !options.external && mayExecute ? "reveal" : "open", path };
}

export async function resolveCollectibleOpenTarget(
  client: ArtifactTargetResolver,
  workspaceId: string,
  target: OpenTarget,
): Promise<OpenTarget | null> {
  if (target.kind !== "file") return null;

  const response = await client.resolveArtifacts(workspaceId, [target]);
  return response.items.find(isWorkspaceContainedArtifactTarget) ?? null;
}
