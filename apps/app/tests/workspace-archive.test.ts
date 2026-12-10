import { describe, expect, test } from "bun:test";

import type { WorkspaceInfo } from "../src/app/lib/desktop";
import { isWorkspaceArchived } from "../src/react-app/domains/session/sidebar/utils";

function workspace(patch: Partial<WorkspaceInfo> = {}): WorkspaceInfo {
  return {
    id: "ws_test",
    name: "Test",
    path: "/tmp/test-workspace",
    preset: "starter",
    workspaceType: "local",
    ...patch,
  };
}

describe("workspace archive", () => {
  test("only a positive archivedAt timestamp marks a workspace as archived", () => {
    expect(isWorkspaceArchived(workspace())).toBe(false);
    expect(isWorkspaceArchived(workspace({ archivedAt: null }))).toBe(false);
    expect(isWorkspaceArchived(workspace({ archivedAt: 0 }))).toBe(false);
    expect(isWorkspaceArchived(workspace({ archivedAt: Date.now() }))).toBe(true);
  });
});
