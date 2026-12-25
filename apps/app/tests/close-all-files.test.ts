import { expect, test } from "bun:test";

import { usePanelTabStore, type PanelTab } from "../src/react-app/domains/session/panel/panel-tab-store";

const file = (id: string): PanelTab => ({ id, type: "artifact", label: id, preview: "text" });
const browser: PanelTab = {
  id: "web", type: "browser", label: "web", url: "https://example.com", favicon: null, status: "ready",
  canGoBack: false, canGoForward: false, ownerSessionId: "s1",
};

test("closes every file and keeps browser tabs and other sessions", () => {
  const store = usePanelTabStore.getState();
  for (const tab of [file("a"), browser, file("b")]) store.openTab("s1", tab);
  store.openTab("s2", file("c"));

  store.closeArtifactTabs("s1");

  const { sessions } = usePanelTabStore.getState();
  expect(sessions.s1.tabs.map((tab) => tab.id)).toEqual(["web"]);
  expect(sessions.s1.activeTabId).toBe("web");
  expect(sessions.s2.tabs.map((tab) => tab.id)).toEqual(["c"]);
});

test("leaves no active tab when only files were open", () => {
  const store = usePanelTabStore.getState();
  store.openTab("s3", file("a"));
  store.openTab("s3", file("b"));
  store.closeArtifactTabs("s3");
  expect(usePanelTabStore.getState().sessions.s3).toMatchObject({ tabs: [], activeTabId: null });
});
