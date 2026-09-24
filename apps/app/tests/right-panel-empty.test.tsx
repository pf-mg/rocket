import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { setLocale, t } from "../src/i18n";
import type { OpenworkServerClient } from "../src/app/lib/openwork-server";
import { createDefaultPlatform, PlatformProvider } from "../src/react-app/kernel/platform";

import {
  absoluteWorkspacePath,
  getPanelFileActions,
  handlePanelEscape,
  PanelEmpty,
  workspaceFileName,
  workspaceNameFromRoot,
  type PanelFileActionDeps,
} from "../src/react-app/domains/session/panel/panel-empty";
import { isHiddenWorkspacePath } from "../src/react-app/domains/session/artifacts/workspace-file-tree";
import {
  getSidePanelSessionKey,
  NO_SESSION_SIDE_PANEL_KEY,
  resolvePanelOpened,
  resolvePanelRailHighlight,
} from "../src/react-app/domains/session/panel/side-panel-session";
import {
  usePanelTabStore,
  type BrowserPanelTab,
} from "../src/react-app/domains/session/panel/panel-tab-store";

const tabStorage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    get length() { return tabStorage.size; },
    clear() { tabStorage.clear(); },
    getItem: (key: string) => tabStorage.get(key) ?? null,
    key: (index: number) => Array.from(tabStorage.keys())[index] ?? null,
    removeItem: (key: string) => { tabStorage.delete(key); },
    setItem: (key: string, value: string) => { tabStorage.set(key, value); },
  },
});

function fakeWorkspaceClient() {
  return {
    listWorkspaceFiles: async () => ({ items: [] }),
  } as unknown as OpenworkServerClient;
}

function renderWithClient(client: OpenworkServerClient | null, onClose?: () => void) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderToStaticMarkup(
    <PlatformProvider value={createDefaultPlatform()}>
      <QueryClientProvider client={queryClient}>
        <PanelEmpty
          sessionId="ses_empty"
          client={client}
          workspaceId={client ? "ws_1" : null}
          workspaceRoot="/Users/demo/My Workspace"
          onClose={onClose}
        />
      </QueryClientProvider>
    </PlatformProvider>,
  );
}

describe("right panel empty state", () => {
  test("lights exactly one rail icon matching the visible panel content", () => {
    expect(resolvePanelRailHighlight(null, null)).toEqual({ browser: false, files: false });
    expect(resolvePanelRailHighlight("extensions", null)).toEqual({ browser: false, files: false });
    expect(resolvePanelRailHighlight("voice", "browser")).toEqual({ browser: false, files: false });
    expect(resolvePanelRailHighlight("panel", "browser")).toEqual({ browser: true, files: false });
    expect(resolvePanelRailHighlight("panel", "artifact")).toEqual({ browser: false, files: true });
    expect(resolvePanelRailHighlight("panel", "app")).toEqual({ browser: false, files: true });
    expect(resolvePanelRailHighlight("panel", null)).toEqual({ browser: false, files: true });
    expect(resolvePanelRailHighlight("panel", "browser", true)).toEqual({ browser: false, files: true });
    expect(resolvePanelRailHighlight(null, "browser", true)).toEqual({ browser: false, files: false });
  });
  test("files view pins over stored tabs until a tab takes over", () => {
    const sessionId = "ses_pin_test";
    const store = usePanelTabStore.getState();
    store.clearSession(sessionId);
    const browserTab: BrowserPanelTab = {
      id: "browser-1",
      type: "browser",
      label: "Google",
      url: "https://www.google.com",
      favicon: null,
      status: "ready",
      canGoBack: false,
      canGoForward: false,
      ownerSessionId: sessionId,
    };
    const filesOnly = () => usePanelTabStore.getState().sessions[sessionId]?.filesOnly ?? false;

    store.openTab(sessionId, browserTab);
    expect(filesOnly()).toBe(false);

    store.setFilesOnly(sessionId, true);
    expect(filesOnly()).toBe(true);

    // Opening an artifact wins over the pinned files view.
    store.openTab(sessionId, { id: "file:a.md", type: "artifact", label: "a.md", preview: "markdown" });
    expect(filesOnly()).toBe(false);

    // Explicitly picking a tab also wins.
    store.setFilesOnly(sessionId, true);
    store.selectTab(sessionId, "browser-1");
    expect(filesOnly()).toBe(false);

    // Background browser syncs never unpin on their own.
    store.setFilesOnly(sessionId, true);
    store.syncBrowserTabs(sessionId, [browserTab], "browser-1");
    expect(filesOnly()).toBe(true);

    store.clearSession(sessionId);
  });
  test("files view pins even before a session exists", () => {
    const store = usePanelTabStore.getState();
    store.clearSession(NO_SESSION_SIDE_PANEL_KEY);
    store.setFilesOnly(NO_SESSION_SIDE_PANEL_KEY, true);
    expect(
      usePanelTabStore.getState().sessions[NO_SESSION_SIDE_PANEL_KEY]?.filesOnly ?? false,
    ).toBe(true);
    store.clearSession(NO_SESSION_SIDE_PANEL_KEY);
  });
  test("native panel-opened never yanks an open panel back to the browser", () => {
    // Agent browsing fires panel-opened on every navigation: when this
    // conversation already shows Library/Files/an artifact, stay put.
    expect(resolvePanelOpened("ses_1", "ses_1", "extensions")).toEqual({ action: "ignore" });
    expect(resolvePanelOpened("ses_1", "ses_1", "panel")).toEqual({ action: "ignore" });
    expect(resolvePanelOpened("ses_1", "ses_1", "voice")).toEqual({ action: "ignore" });
    // Closed panel still auto-opens so the browser doesn't load silently.
    expect(resolvePanelOpened("ses_1", "ses_1", null)).toEqual({ action: "open-current" });
    // A background conversation only marks its own panel open.
    expect(resolvePanelOpened("ses_2", "ses_1", "extensions")).toEqual({
      action: "open-owner",
      sessionKey: "ses_2",
    });
  });
  test("keeps the panel addressable before a session exists", () => {
    expect(getSidePanelSessionKey(null)).toBe(NO_SESSION_SIDE_PANEL_KEY);
    expect(getSidePanelSessionKey("")).toBe(NO_SESSION_SIDE_PANEL_KEY);
    expect(getSidePanelSessionKey("   ")).toBe(NO_SESSION_SIDE_PANEL_KEY);
    expect(getSidePanelSessionKey("ses_existing")).toBe("ses_existing");
  });

  test("derives the workspace name from the root path", () => {
    expect(workspaceNameFromRoot("/Users/demo/My Workspace")).toBe("My Workspace");
    expect(workspaceNameFromRoot("/Users/demo/My Workspace/")).toBe("My Workspace");
    expect(workspaceNameFromRoot("")).toBe("Workspace");
  });

  test("derives file names and absolute paths from workspace entries", () => {
    expect(workspaceFileName("seminario/seminario.md")).toBe("seminario.md");
    expect(absoluteWorkspacePath("/Users/demo/My Workspace/", "seminario/seminario.md")).toBe(
      "/Users/demo/My Workspace/seminario/seminario.md",
    );
  });

  test("offers copy actions everywhere and desktop actions only on local workspaces", () => {
    setLocale("en");
    const copied: string[] = [];
    const opened: string[] = [];
    const revealed: string[] = [];
    const deps: PanelFileActionDeps = {
      copyText: (text) => { copied.push(text); },
      openPath: (path) => { opened.push(path); },
      revealPath: (path) => { revealed.push(path); },
      canUseDesktopActions: false,
    };
    const entry = { path: "seminario/seminario.md", kind: "file" } as never;

    const remoteActions = getPanelFileActions("/Users/demo/Ws", deps);
    expect(remoteActions.map((action) => action.id)).toEqual([
      "copy-name",
      "copy-relative",
      "copy-full",
    ]);
    expect(remoteActions.map((action) => action.label)).toEqual([
      "Copy file name",
      "Copy relative path",
      "Copy full path",
    ]);

    const desktopActions = getPanelFileActions("/Users/demo/Ws", {
      ...deps,
      canUseDesktopActions: true,
    });
    expect(desktopActions.map((action) => action.id)).toEqual([
      "copy-name",
      "copy-relative",
      "copy-full",
      "open-default",
      "reveal",
    ]);

    for (const action of desktopActions) action.run(entry);
    expect(copied).toEqual([
      "seminario.md",
      "seminario/seminario.md",
      "/Users/demo/Ws/seminario/seminario.md",
    ]);
    expect(opened).toEqual(["/Users/demo/Ws/seminario/seminario.md"]);
    expect(revealed).toEqual(["/Users/demo/Ws/seminario/seminario.md"]);
    setLocale("en");
  });

  test("labels file actions in pt-BR", () => {
    setLocale("pt-BR");
    const actions = getPanelFileActions("/Users/demo/Ws", {
      copyText: () => undefined,
      openPath: () => undefined,
      revealPath: () => undefined,
      canUseDesktopActions: true,
    });
    expect(actions.map((action) => action.label)).toEqual([
      "Copiar nome de arquivo",
      "Copiar caminho relativo",
      "Copiar caminho completo",
      "Abrir externamente",
      "Mostrar na pasta",
    ]);
    setLocale("en");
  });

  test("shares header and per-file action labels in en and pt-BR", () => {
    setLocale("en");
    expect(t("panel.download")).toBe("Download");
    expect(t("panel.show_in_folder")).toBe("Show in folder");
    expect(t("panel.open_externally")).toBe("Open externally");
    setLocale("pt-BR");
    expect(t("panel.download")).toBe("Baixar");
    expect(t("panel.show_in_folder")).toBe("Mostrar na pasta");
    expect(t("panel.open_externally")).toBe("Abrir externamente");
    setLocale("en");
  });

  test("falls back to the session message without a workspace client", () => {
    setLocale("en");
    const html = renderWithClient(null);

    expect(html).toContain("No files or artifacts yet");
    expect(html).not.toContain("Choose a destination");
    expect(html).not.toContain("Panel destinations");
    setLocale("en");
  });

  test("renders the workspace file browser instead of a destination chooser", () => {
    setLocale("en");
    const html = renderWithClient(fakeWorkspaceClient());

    expect(html).toContain("Workspace files");
    expect(html).toContain("My Workspace files");
    expect(html).toContain('placeholder="Search files"');
    expect(html).not.toContain("Choose a destination");
    expect(html).not.toContain("Library");
    expect(html).not.toContain("Close panel");
    setLocale("en");
  });

  test("shows a close button in the pinned files title only when closable", () => {
    setLocale("en");
    const pinned = renderWithClient(fakeWorkspaceClient(), () => undefined);
    expect(pinned).toContain('aria-label="Close panel"');

    const unpinned = renderWithClient(fakeWorkspaceClient());
    expect(unpinned).not.toContain("Close panel");
    setLocale("en");
  });

  test("translates the file search UI in pt-BR", () => {    setLocale("pt-BR");
    const html = renderWithClient(fakeWorkspaceClient());

    expect(html).toContain('placeholder="Buscar arquivos"');
    expect(html).toContain("Buscar arquivos de My Workspace");
    setLocale("en");
  });

  test("renders workspace fallback labels in pt-BR", () => {
    setLocale("pt-BR");
    const html = renderWithClient(null);

    expect(html).toContain("Nenhum arquivo ou artefato ainda");
    expect(html).not.toContain("Escolha um destino");
    setLocale("en");
  });

  test("hides dotfiles and dot-directories from the workspace tree", () => {
    expect(isHiddenWorkspacePath(".DS_Store")).toBe(true);
    expect(isHiddenWorkspacePath(".opencode/config.json")).toBe(true);
    expect(isHiddenWorkspacePath("src/.hidden/file.ts")).toBe(true);
    expect(isHiddenWorkspacePath("DESIGN.md")).toBe(false);
    expect(isHiddenWorkspacePath("seminario/seminario.md")).toBe(false);
  });

  test("closes on Escape without consuming unrelated keys", () => {
    let closeCount = 0;

    expect(handlePanelEscape("ArrowDown", () => { closeCount += 1; })).toBe(false);
    expect(handlePanelEscape("Escape", () => { closeCount += 1; })).toBe(true);
    expect(closeCount).toBe(1);
  });
});
