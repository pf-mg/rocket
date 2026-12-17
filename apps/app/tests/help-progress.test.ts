import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ url: "http://localhost/" });

const {
  clearHelpProgress,
  clearProductTourRequest,
  getHelpProgress,
  hasProductTourRequest,
  markProductTourSeen,
  requestProductTour,
  setHelpProgress,
} = await import("../src/react-app/domains/help/help-progress");

beforeEach(() => {
  window.localStorage.clear();
  clearHelpProgress();
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

describe("help progress", () => {
  test("starts with tour unseen and checklist visible", () => {
    const progress = getHelpProgress();
    expect(progress.tourSeen).toBe(false);
    expect(progress.checklistDismissed).toBe(false);
    expect(progress.checklistDone).toEqual({});
  });

  test("persists checklist items and dismissal", () => {
    setHelpProgress((current) => ({
      ...current,
      checklistDismissed: true,
      checklistDone: { ...current.checklistDone, templates: true, prompts: false },
    }));
    const stored = JSON.parse(window.localStorage.getItem("rocket.help.progress.v1") ?? "{}");
    expect(stored.checklistDismissed).toBe(true);
    expect(stored.checklistDone).toEqual({ templates: true });
  });

  test("tracks tour request and completion separately from seen state", () => {
    expect(hasProductTourRequest()).toBe(false);
    requestProductTour();
    expect(hasProductTourRequest()).toBe(true);
    clearProductTourRequest();
    expect(hasProductTourRequest()).toBe(false);
    markProductTourSeen();
    expect(getHelpProgress().tourSeen).toBe(true);
  });
});
