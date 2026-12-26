import { describe, expect, test } from "bun:test";

import type { OpenTarget } from "../src/react-app/domains/session/artifacts/open-target";
import { resolveLocalTargetPath } from "../src/react-app/domains/session/artifacts/open-target";
import {
  isWorkspaceContainedArtifactTarget,
  planLocalFileOpen,
  resolveCollectibleOpenTarget,
} from "../src/react-app/domains/session/artifacts/resolve-open-target";

const target: OpenTarget = {
  id: "file:src/main.ts",
  kind: "file",
  value: "src/main.ts",
  name: "main.ts",
  preview: "code",
  confidence: 1,
  reason: "test",
};

describe("on-demand artifact target resolution", () => {
  test("accepts verified collectible files contained by the workspace", async () => {
    const resolved = await resolveCollectibleOpenTarget({
      resolveArtifacts: async () => ({ items: [{ ...target, exists: true }] }),
    }, "workspace_1", target);

    expect(resolved).toEqual({ ...target, exists: true });
  });

  test("rejects missing, absolute, and parent-relative targets", async () => {
    const missing = await resolveCollectibleOpenTarget({
      resolveArtifacts: async () => ({ items: [{ ...target, exists: false }] }),
    }, "workspace_1", target);

    expect(missing).toBeNull();
    expect(isWorkspaceContainedArtifactTarget({ ...target, value: "/tmp/main.ts", exists: true })).toBe(false);
    expect(isWorkspaceContainedArtifactTarget({ ...target, value: "../main.ts", exists: true })).toBe(false);
  });

  test("identifies local file links that resolve outside the workspace for external open", () => {
    expect(resolveLocalTargetPath("/work/project", "reports/answer.md")).toEqual({
      path: "/work/project/reports/answer.md",
      outsideWorkspace: false,
    });
    expect(resolveLocalTargetPath("/work/project", "../shared/answer.md")).toEqual({
      path: "/work/shared/answer.md",
      outsideWorkspace: true,
    });
    expect(resolveLocalTargetPath("/work/project", "/Users/ana/notes/answer.md")).toEqual({
      path: "/Users/ana/notes/answer.md",
      outsideWorkspace: true,
    });
    expect(resolveLocalTargetPath("/work/project", "file:///Users/ana/notes/answer.md")).toEqual({
      path: "/Users/ana/notes/answer.md",
      outsideWorkspace: true,
    });
    expect(resolveLocalTargetPath("C:\\work\\project", "..\\shared\\answer.md")).toEqual({
      path: "c:/work/shared/answer.md",
      outsideWorkspace: true,
    });
    expect(resolveLocalTargetPath("C:\\work\\project", "reports\\answer.md")).toEqual({
      path: "c:/work/project/reports/answer.md",
      outsideWorkspace: false,
    });
  });

  test("opens files without the workspace server when the system handles them", () => {
    const note = { ...target, value: "/Users/ana/Notas/Módulo 1.md", preview: "markdown" as const };
    expect(planLocalFileOpen("/work/project", note)).toEqual({ action: "open", path: note.value });
    expect(planLocalFileOpen("/work/project", note, { external: true, reveal: true })).toEqual({ action: "reveal", path: note.value });
    expect(planLocalFileOpen("/work/project", target, { external: true })).toEqual({ action: "open", path: "/work/project/src/main.ts" });
    expect(planLocalFileOpen("/work/project", target)).toBeNull();
  });

  test("a plain click outside the workspace never runs a file or contacts a network host", () => {
    const script = { ...target, value: "/tmp/run.command", preview: "external" as const };
    expect(planLocalFileOpen("/work/project", script)?.action).toBe("reveal");
    expect(planLocalFileOpen("/work/project", { ...target, value: "//host/share/a.md" }, { external: true })?.action).toBe("blocked");
  });
});
