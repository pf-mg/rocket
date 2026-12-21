import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ url: "http://localhost/" });

const {
  checklistItemsForConnectedProviders,
  clearHelpProgress,
  clearProductTourRequest,
  getHelpProgress,
  hasProductTourRequest,
  markChecklistItemForTour,
  markChecklistItemsDone,
  markProductTourSeen,
  pendingProductTourContext,
  pendingProductTourId,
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
    expect(pendingProductTourId()).toBe("essential");
    clearProductTourRequest();
    expect(hasProductTourRequest()).toBe(false);
    markProductTourSeen();
    expect(getHelpProgress().tourSeen).toBe(true);
    expect(getHelpProgress().toursSeen.essential).toBe(true);
  });

  test("tracks optional tours independently from the essential tour", () => {
    requestProductTour("documents", { workspaceId: "ws_123" });
    expect(pendingProductTourId()).toBe("documents");
    expect(pendingProductTourContext()).toEqual({ workspaceId: "ws_123" });
    clearProductTourRequest();
    expect(pendingProductTourContext()).toEqual({});
    markProductTourSeen("documents");
    expect(getHelpProgress().tourSeen).toBe(false);
    expect(getHelpProgress().toursSeen.documents).toBe(true);
  });

  test("supports the pleiades tour id", () => {
    requestProductTour("pleiades", { workspaceId: "ws_abc" });
    expect(pendingProductTourId()).toBe("pleiades");
    expect(pendingProductTourContext()).toEqual({ workspaceId: "ws_abc" });
    clearProductTourRequest();
  });

  test("supports the browser tour id and marks its checklist item", () => {
    requestProductTour("browser", { workspaceId: "ws_abc" });
    expect(pendingProductTourId()).toBe("browser");
    expect(pendingProductTourContext()).toEqual({ workspaceId: "ws_abc" });
    clearProductTourRequest();

    markChecklistItemForTour("browser");
    expect(getHelpProgress().checklistDone.browser).toBe(true);
  });

  test("detects Ollama and Pleiades connected providers for checklist completion", () => {
    expect(checklistItemsForConnectedProviders(["ollama"], {})).toEqual(["ollama"]);
    expect(checklistItemsForConnectedProviders(["ollama"], { ollama: true })).toEqual([]);
    expect(checklistItemsForConnectedProviders(["ollama", "pleiades"], {})).toEqual([
      "ollama",
      "pleiades",
    ]);
    expect(checklistItemsForConnectedProviders(["openai"], {})).toEqual([]);
  });

  test("marks checklist items when a resource tour is finished", () => {
    markChecklistItemForTour("ollama");
    expect(getHelpProgress().checklistDone.ollama).toBe(true);

    markChecklistItemForTour("documents");
    expect(getHelpProgress().checklistDone.templates).toBe(true);

    markChecklistItemForTour("essential");
    expect(getHelpProgress().checklistDone).toEqual({ ollama: true, templates: true });

    markChecklistItemsDone(["ollama", "templates"]);
    expect(getHelpProgress().checklistDone).toEqual({ ollama: true, templates: true });
  });
});
