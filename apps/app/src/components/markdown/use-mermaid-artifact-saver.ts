import { useCallback } from "react";

import { useOpenTargets } from "@/lib/target-provider";
import type { OpenTarget } from "@/react-app/domains/session/artifacts/open-target";
import { useWorkspaceMaybe } from "@/react-app/shell/workspace-provider";

import { mermaidArtifactPaths, type MermaidArtifactSaveHandler } from "./mermaid";

export function useMermaidArtifactSaver(): MermaidArtifactSaveHandler | undefined {
  const workspace = useWorkspaceMaybe();
  const { onOpenTarget } = useOpenTargets();
  const client = workspace?.openworkServerClient ?? null;
  const workspaceId = workspace?.workspaceId ?? "";

  const save = useCallback<MermaidArtifactSaveHandler>(async (input) => {
    if (!client || !workspaceId) return null;

    const paths = mermaidArtifactPaths(input.index);
    const name = paths.source.split("/").pop() ?? "diagram.mmd";
    const [pngData, svgData] = await Promise.all([
      input.png.arrayBuffer(),
      new Blob([input.svg], { type: "image/svg+xml" }).arrayBuffer(),
    ]);

    await Promise.all([
      client.writeWorkspaceFile(workspaceId, {
        path: paths.source,
        content: input.source,
        baseUpdatedAt: null,
      }),
      client.writeWorkspaceBinaryFile(workspaceId, {
        path: paths.png,
        data: pngData,
        baseUpdatedAt: null,
      }),
      client.writeWorkspaceBinaryFile(workspaceId, {
        path: paths.svg,
        data: svgData,
        baseUpdatedAt: null,
      }),
    ]);

    const target: OpenTarget = {
      id: `file:${paths.source.toLowerCase()}`,
      kind: "file",
      value: paths.source,
      name,
      preview: "markdown",
      confidence: 100,
      reason: "saved mermaid diagram",
      exists: true,
    };
    onOpenTarget?.(target);

    return { path: paths.source, name };
  }, [client, onOpenTarget, workspaceId]);

  return client && workspaceId ? save : undefined;
}
