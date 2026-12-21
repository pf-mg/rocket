import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ url: "http://localhost/" });

const {
  clearHelpProgress,
  clearProductTourRequest,
  getHelpProgress,
  pendingProductTourContext,
  pendingProductTourId,
} = await import("../src/react-app/domains/help/help-progress");
const { markWorkspaceCreatedForOnboarding } = await import(
  "../src/react-app/domains/onboarding/workspace-onboarding"
);

beforeEach(() => {
  window.localStorage.clear();
  clearHelpProgress();
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

describe("workspace onboarding handoff", () => {
  test("marks the workspace checklist item and requests the essential tour with the workspace", () => {
    markWorkspaceCreatedForOnboarding(" ws_123 ");

    expect(getHelpProgress().checklistDone.create_workspace).toBe(true);
    expect(pendingProductTourId()).toBe("essential");
    expect(pendingProductTourContext()).toEqual({ workspaceId: "ws_123" });

    clearProductTourRequest();
  });

  test("still requests the essential tour without a workspace id", () => {
    markWorkspaceCreatedForOnboarding(null);

    expect(getHelpProgress().checklistDone.create_workspace).toBe(true);
    expect(pendingProductTourId()).toBe("essential");
    expect(pendingProductTourContext()).toEqual({});

    clearProductTourRequest();
  });
});
