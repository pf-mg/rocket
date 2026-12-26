// Embedded browser panel: tab state, BrowserView lifecycle, menu overlay,
// proxy configuration, and browser IPC registrations. Extracted from
// main.mjs as a factory so the main process only owns window creation.
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { app, WebContentsView, clipboard, dialog, session, shell } from "electron";
import {
  BACKGROUND_TAB_PRESENCE_BOUNDS,
  backgroundTabEmulationCommands,
  createBrowserTabRegistry,
  foregroundTabEmulationCommands,
} from "@openwork/browser-tabs";
import { runDetachedTask } from "./process-resilience.mjs";
import { createBrowserTaskHost } from "./browser-task.mjs";
import { createDownloadCaptures } from "./browser-downloads.mjs";
import { createBrowserGuards, DEFAULT_BROWSER_GUARD_CONFIG, normalizeBrowserGuardConfig, resetBrowserGuardConfig, saveBrowserGuardConfig } from "./browser-guards.mjs";
import { createBrowserScopeStore } from "./browser-scope.mjs";
import { DESKTOP_TRANSFER_MAX_BYTES, placeDownloadedFile } from "./binary-transfer.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BROWSER_SESSION_PARTITION = "persist:openwork-browser";
const BROWSER_DEFAULT_URL = "about:blank";
// URL a user-initiated new tab (the "+" button / opening the browser panel)
// lands on. The agent's programmatic path keeps BROWSER_DEFAULT_URL.
const BROWSER_NEW_TAB_URL = "https://www.google.com";
const MENU_OVERLAY_HTML = "overlay.html";
const MENU_OVERLAY_WIDTH = 196;
const MENU_OVERLAY_HEIGHT = 176;
const MENU_OVERLAY_READY_TIMEOUT_MS = 2000;
// A page that keeps opening windows must not fill the panel.
const MAX_TABS_WITH_POPUPS = 20;
// Shared by every built-in browser tab, including the ones a page opens.
const BROWSER_TAB_WEB_PREFERENCES = {
  backgroundThrottling: false,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  preload: path.join(__dirname, "browser-content-preload.cjs"),
  partition: BROWSER_SESSION_PARTITION,
};

export function createBrowserPanel({ getWindow, remoteDebugPort, onDeepLink, getAuthorizedRoots = async () => [], guardConfig = DEFAULT_BROWSER_GUARD_CONFIG, guardConfigPath = null, scopePath = null }) {
  const browserScope = createBrowserScopeStore({ filePath: scopePath });
  let currentGuardConfig = normalizeBrowserGuardConfig(guardConfig);
  let browserGuards = createBrowserGuards(currentGuardConfig);
  // The task host and navigation handler keep this facade, so saving the
  // config from Settings applies to the next browser action without restart.
  const guardFacade = {
    blockedNavigation: (value) => browserGuards.blockedNavigation(value),
    blockedClick: (target) => browserGuards.blockedClick(target),
    dangerousControlLabel: (value, pageUrl) => browserGuards.dangerousControlLabel(value, pageUrl),
    hintsFor: (value) => browserGuards.hintsFor(value),
  };
  function applyBrowserGuardConfig(next) {
    currentGuardConfig = normalizeBrowserGuardConfig(next);
    browserGuards = createBrowserGuards(currentGuardConfig);
    return currentGuardConfig;
  }
  // tabId -> { tabId, view, favicon, background }. Order, ownership, the active
  // tab per conversation, and which conversation is on screen live in the
  // registry; this map only holds the native views.
  const browserTabs = new Map();
  const registry = createBrowserTabRegistry();
  let browserViewVisible = false;
  // Last browser panel bounds reported by the renderer, in renderer CSS pixels.
  // Converted to window device-independent pixels at every setBounds call.
  let lastBrowserBounds = null;
  let browserTabCounter = 0;
  let browserSessionCache = null;
  const approvedCertificates = new Set();
  const certificatePrompts = new Map();
  let certificateVerifyProcInstalled = false;

  function browserSessionInstance() {
    if (!browserSessionCache) browserSessionCache = session.fromPartition(BROWSER_SESSION_PARTITION);
    return browserSessionCache;
  }

  // Downloads the agent starts are captured in app staging instead of opening
  // the native save dialog. A tab the person opened is not intercepted: its
  // downloads keep the ordinary Electron behavior.
  const downloadStagingRoot = () => path.join(app.getPath("userData"), "browser-downloads");
  const browserDownloads = createDownloadCaptures({ stagingRoot: downloadStagingRoot() });
  let downloadCaptureInstalled = false;

  function tabForWebContents(webContents) {
    if (!webContents) return null;
    for (const tab of browserTabs.values()) {
      if (tab.view.webContents === webContents) return tab;
    }
    return null;
  }

  function installDownloadCapture() {
    if (downloadCaptureInstalled) return;
    downloadCaptureInstalled = true;
    browserSessionInstance().on("will-download", (_event, item, webContents) => {
      const tab = tabForWebContents(webContents);
      // Only an agent-driven tab is captured. A person's own tab may belong to
      // the same conversation, so ownership alone is not enough.
      if (!tab?.agentControlled || tab.view.webContents.isDestroyed()) return;
      try {
        browserDownloads.capture(tab.tabId, item);
      } catch {
        // Without a capture path Electron falls back to its usual dialog,
        // which is better than failing the download or the main process.
      }
    });
  }

  // The agent may drive a tab the person opened (for example, a signed-in SEI
  // session). From its first navigation or action, downloads in that tab are
  // the agent's and no longer open the native dialog.
  function adoptBrowserTab(tabId) {
    const tab = getBrowserTab(tabId);
    if (tab) tab.agentControlled = true;
  }

  function downloadError(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function transferCode(error, fallback) {
    if (error?.name === "AbortError" || error?.name === "TimeoutError") return "download_interrupted";
    const code = typeof error?.code === "string" ? error.code : "";
    if (code === "destination-exists") return "destination_exists";
    if (code === "unauthorized-path" || code === "symlink-path" || code === "unauthorized-source" || code === "invalid-source" || code === "invalid-staging") return "unauthorized_path";
    if (code === "file-too-large") return "file_too_large";
    if (code === "zero-byte-file") return "empty_download";
    if (code === "size-mismatch") return "download_changed";
    if (/^ENOSPC$/.test(code)) return "disk_full";
    return fallback;
  }

  // The engine's own workspace directory is the strongest signal available for
  // a session whose workspace is not in the desktop's registry (a folder opened
  // directly, for example). The value comes from the server, never from page
  // content or model input, and still has to contain the destination.
  async function downloadRoots(workspaceRoot) {
    const roots = [];
    if (typeof workspaceRoot === "string" && path.isAbsolute(workspaceRoot)) {
      const resolved = path.resolve(workspaceRoot);
      const home = os.homedir();
      const volumeRoot = path.parse(resolved).root;
      const ancestorOfHome = home.startsWith(`${resolved}${path.sep}`);
      if (resolved !== volumeRoot && resolved !== home && !ancestorOfHome) roots.push(resolved);
    }
    let registered = [];
    try { registered = await getAuthorizedRoots(); } catch { registered = []; }
    for (const root of Array.isArray(registered) ? registered : []) {
      if (typeof root === "string" && path.isAbsolute(root)) roots.push(root);
    }
    return [...new Set(roots)];
  }

  /** @param {string} tabId @param {string} destinationPath @param {{ signal?: AbortSignal, timeoutMs?: number, workspaceRoot?: string }} options */
  async function saveCapturedDownload(tabId, destinationPath, { signal, timeoutMs = 30_000, workspaceRoot } = {}) {
    const tab = getBrowserTab(tabId);
    if (!tab || tab.view.webContents.isDestroyed()) {
      throw downloadError("tab_closed", "The browser tab closed before the download could be saved.");
    }
    if (!tab.agentControlled) {
      throw downloadError("download_unavailable", "Downloads are captured only in tabs this conversation opened for the agent.");
    }
    const capture = browserDownloads.latest(tabId);
    if (!capture) {
      throw downloadError("download_missing", "This tab has no download waiting to be saved. Click the page's download control first, then save it.");
    }
    const settled = await browserDownloads.wait(capture, timeoutMs, signal);
    if (!settled) {
      throw downloadError("download_incomplete", "The download did not finish in time. Call this tool again after it completes; do not start another download.");
    }
    if (settled.state === "cancelled") {
      throw downloadError("download_cancelled", "The download was cancelled on the page, so there is no file to save. Start it again.");
    }
    if (settled.state !== "completed") {
      throw downloadError("download_failed", "The download failed before any bytes could be saved. Start it again and inspect the page if it fails repeatedly.");
    }
    let placed;
    try {
      placed = await placeDownloadedFile({
        sourcePath: capture.path,
        destinationPath,
        maxBytes: DESKTOP_TRANSFER_MAX_BYTES,
      }, {
        authorizedRoots: await downloadRoots(workspaceRoot),
        stagingDir: downloadStagingRoot(),
        signal,
      });
    } catch (error) {
      const code = transferCode(error, "download_failed");
      const guidance = code === "destination_exists"
        ? " Choose a new destination path; an existing file is never overwritten."
        : code === "unauthorized_path"
          ? " Save it inside the workspace directory this conversation is using."
          : "";
      throw downloadError(code, `${error?.message || "The download could not be saved."}${guidance}`);
    }
    browserDownloads.deliver(capture);
    return { path: placed.path, bytes: placed.bytes, name: capture.name, mime: capture.mime };
  }
  // Active proxy for the built-in browser session: { rules, username, password }.
  let browserProxy = null;
  let menuOverlayView = null;
  let menuOverlayRequest = null;
  let menuOverlayReady = false;
  let menuOverlayReadyResolvers = [];
  let menuOverlayShowSerial = 0;

  function window() {
    return getWindow?.() ?? null;
  }

  function resetMenuOverlayReady({ resolvePending = false } = {}) {
    menuOverlayReady = false;
    if (resolvePending) {
      const resolvers = menuOverlayReadyResolvers.splice(0);
      for (const resolve of resolvers) resolve(false);
    }
  }

  function markMenuOverlayReady(view) {
    if (!view || view.webContents.isDestroyed()) return;
    menuOverlayReady = true;
    const resolvers = menuOverlayReadyResolvers.splice(0);
    for (const resolve of resolvers) resolve(true);
  }

  function waitForMenuOverlayReady(view) {
    if (menuOverlayReady) return Promise.resolve(true);
    return new Promise((resolve) => {
      let timer = null;
      const done = (ready) => {
        if (timer) clearTimeout(timer);
        menuOverlayReadyResolvers = menuOverlayReadyResolvers.filter((candidate) => candidate !== done);
        resolve(ready);
      };
      timer = setTimeout(() => done(false), MENU_OVERLAY_READY_TIMEOUT_MS);
      menuOverlayReadyResolvers.push(done);
      if (!view || view.webContents.isDestroyed()) done(false);
    });
  }

  /** Send an IPC message to the main renderer, guarding against disposed frames. */
  function sendToRenderer(channel, payload) {
    const mainWindow = window();
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    try { mainWindow.webContents.send(channel, payload); } catch { /* window closing */ }
  }

  function createBrowserTabId() {
    browserTabCounter += 1;
    return `tab_${Date.now().toString(36)}_${browserTabCounter.toString(36)}`;
  }

  function normalizeBrowserUrl(url, fallback = BROWSER_DEFAULT_URL) {
    const target = typeof url === "string" && url.trim() ? url.trim() : fallback;
    if (!target || target === "about:blank") return "about:blank";
    if (/^(https?|file|data):/i.test(target)) return target;
    return `https://${target}`;
  }

  function isMainWindowAllowedNavigation(url) {
    if (!url) return true;
    if (url.startsWith("file://") || url.startsWith("data:")) return true;
    try {
      const target = new URL(url);
      if (target.hostname === "127.0.0.1" || target.hostname === "localhost" || target.hostname === "[::1]") return true;
      const currentUrl = window()?.webContents.getURL();
      if (!currentUrl || currentUrl === "about:blank") return true;
      const current = new URL(currentUrl);
      return target.origin === current.origin;
    } catch {
      return true;
    }
  }

  function routeBlockedMainWindowNavigation(url) {
    if (!/^https?:\/\//i.test(String(url ?? ""))) return;
    const ownerSessionId = registry.visibleSessionId();
    setImmediate(() => {
      let origin = null;
      try { origin = new URL(String(url)).origin; } catch { /* fall through to a new tab */ }
      const ownTabs = ownerSessionId
        ? registry.tabsFor(ownerSessionId).map(({ tabId }) => getBrowserTab(tabId)).filter(Boolean)
        : [];
      const sameSite = (tab) => {
        try { return new URL(tab.view.webContents.getURL()).origin === origin; } catch { return false; }
      };
      const activeId = ownerSessionId ? registry.activeTabIdFor(ownerSessionId) : null;
      // Do not open a second tab on a site the conversation already has open:
      // systems such as SEI reject or invalidate the signed-in session.
      const reusable = ownTabs.find((tab) => tab.tabId === activeId && sameSite(tab)) ?? ownTabs.find(sameSite);
      if (reusable) {
        if (registry.onScreenTabId() !== reusable.tabId) selectBrowserTab(reusable.tabId);
        trackMainNavigation(reusable, String(url));
        runDetachedTask("navigate browser tab", () => reusable.view.webContents.loadURL(String(url)));
        return;
      }
      createBrowserTab(url, { select: true, initializeBlank: false, ownerSessionId });
    });
  }

  const taskHost = createBrowserTaskHost({
    getTab: getBrowserTab,
    tabsFor: (sessionId) => registry.tabsFor(sessionId).map((item) => getBrowserTab(item.tabId)).filter(Boolean),
    ownerOf: (tabId) => registry.ownerOf(tabId),
    activeFor: (sessionId) => registry.activeTabIdFor(sessionId),
    isVisible: (tabId) => browserViewVisible && registry.onScreenTabId() === tabId,
    enabled: () => true,
    allowed: async (url) => { try { return ["http:", "https:"].includes(new URL(url).protocol); } catch { return false; } },
    openTab: async (url, sessionId, signal, beforeLoad) => {
      signal?.throwIfAborted();
      const tab = createBrowserTab("about:blank", { select: true, initializeBlank: false, deferBackground: true, ownerSessionId: sessionId, agentControlled: true });
      const closeAfterNavigation = () => {
        if (getBrowserTab(tab.tabId) === tab) closeBrowserTab(tab.tabId, { deferNativeClose: true });
      };
      signal?.addEventListener("abort", closeAfterNavigation, { once: true });
      try {
        await beforeLoad?.(tab);
        signal?.throwIfAborted();
        trackMainNavigation(tab, url);
        await tab.view.webContents.loadURL(url);
        signal?.throwIfAborted();
        if (registry.surfacingFor(tab.tabId) === "background") enterBackgroundMode(tab);
        return tab;
      } catch (error) {
        // A navigation that became a download is not a failed open: the file is
        // in staging, so the tab stays alive until the agent saves it.
        if (browserDownloads.count(tab.tabId) === 0) closeAfterNavigation();
        throw error;
      } finally {
        signal?.removeEventListener("abort", closeAfterNavigation);
      }
    },
    navigate: (tab, url) => {
      trackMainNavigation(tab, url);
      return tab.view.webContents.loadURL(url);
    },
    changed: () => sendBrowserState(),
    siteTools: async () => ({ ok: false, code: "unsupported", error: "WebMCP indisponível no Rocket." }),
    runSiteTool: async () => ({ ok: false, code: "unsupported", error: "WebMCP indisponível no Rocket." }),
    saveDownload: (tabId, destinationPath, options) => saveCapturedDownload(tabId, destinationPath, options),
    downloadCount: (tabId) => browserDownloads.count(tabId),
    blockedNavigationCount: (tabId) => getBrowserTab(tabId)?.blockedNavigationCount ?? 0,
    lastBlockedNavigation: (tabId) => getBrowserTab(tabId)?.lastBlockedNavigation ?? null,
    openedTabs: (tabId) => (getBrowserTab(tabId)?.openedTabIds ?? []).filter((id) => browserTabs.has(id)),
    adoptTab: adoptBrowserTab,
    guards: guardFacade,
  });

  async function openBrowserUrlForAutomation(rawUrl, provider = "auto", { ownerSessionId = null } = {}) {
    const result = await taskHost.request({ sessionId: ownerSessionId, operation: "open", args: { url: normalizeBrowserUrl(rawUrl), provider } });
    if (!result.ok) throw new Error(result.error);
    return result;
  }

  function getBrowserTab(tabId = registry.onScreenTabId()) {
    return tabId ? browserTabs.get(tabId) ?? null : null;
  }

  function tabForView(view) {
    for (const tab of browserTabs.values()) {
      if (tab.view === view) return tab;
    }
    return null;
  }

  function urlParts(value) {
    try {
      const parsed = new URL(String(value ?? ""));
      if (parsed.protocol !== "https:") return null;
      return { origin: parsed.origin, hostname: parsed.hostname };
    } catch {
      return null;
    }
  }

  function trackMainNavigation(tab, url) {
    if (!tab) return;
    const navigation = /^https?:\/\//i.test(String(url ?? "")) ? urlParts(url) : null;
    tab.pendingMainNavigation = navigation ? { origin: navigation.origin, hostname: navigation.hostname } : null;
  }

  async function promptCertificateProceed({ hostname, error, certificate }) {
    const options = {
      type: "warning",
      buttons: ["Cancelar", "Continuar mesmo assim"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      message: `O certificado de ${hostname} não é confiável`,
      detail: [
        `Erro: ${error || "erro de certificado"}`,
        certificate?.issuerName ? `Emissor: ${certificate.issuerName}` : null,
        "",
        "Continuar expõe a conexão a terceiros. Só prossiga se confiar nesta rede e neste site.",
      ].filter((line) => line !== null).join("\n"),
    };
    const mainWindow = window();
    const result = mainWindow
      ? await dialog.showMessageBox(mainWindow, options)
      : await dialog.showMessageBox(options);
    return result?.response === 1;
  }

  function certificateFingerprint(certificate) {
    const data = typeof certificate?.data === "string" ? certificate.data : "";
    if (!data) return null;
    return createHash("sha256").update(data).digest("hex");
  }

  function isAuthorityInvalid(request) {
    if (request?.errorCode === -202) return true;
    const result = String(request?.verificationResult ?? "");
    return result.endsWith("ERR_CERT_AUTHORITY_INVALID");
  }

  function hostHasPendingMainNavigation(hostname) {
    for (const tab of browserTabs.values()) {
      if (tab.pendingMainNavigation?.hostname?.toLowerCase() === hostname) return true;
    }
    return false;
  }

  // Electron's per-webContents certificate-error event never fires for
  // WebSockets, so the embedded browser approves the certificate at the session
  // level. Once the user continues, the exact certificate is trusted for the
  // rest of the session (document, subresources and wss:// calls alike).
  function ensureCertificateVerifyProc() {
    if (certificateVerifyProcInstalled) return;
    certificateVerifyProcInstalled = true;
    browserSessionInstance().setCertificateVerifyProc((request, callback) => {
      const fingerprint = certificateFingerprint(request?.certificate);
      if (fingerprint && approvedCertificates.has(fingerprint)) {
        callback(0);
        return;
      }
      const hostname = String(request?.hostname ?? "").trim().toLowerCase();
      if (!hostname || !isAuthorityInvalid(request) || !hostHasPendingMainNavigation(hostname)) {
        callback(-3);
        return;
      }
      const key = fingerprint ?? hostname;
      let prompt = certificatePrompts.get(key);
      if (!prompt) {
        prompt = promptCertificateProceed({
          hostname,
          error: request?.verificationResult || "net::ERR_CERT_AUTHORITY_INVALID",
          certificate: request?.certificate,
        })
          .catch(() => false)
          .then((allow) => {
            if (allow && fingerprint) approvedCertificates.add(fingerprint);
            certificatePrompts.delete(key);
            return allow;
          });
        certificatePrompts.set(key, prompt);
      }
      void prompt.then((allow) => {
        try {
          callback(allow ? 0 : -3);
        } catch {
          // The request may have been torn down while the dialog was open.
        }
      });
    });
  }

  function getActiveBrowserView() {
    return getBrowserTab()?.view ?? null;
  }

  function getActiveWebContents() {
    return getActiveBrowserView()?.webContents ?? null;
  }

  function getBrowserTabLabel(title, url) {
    if (title) {
      return title;
    }

    if (url && url !== "about:blank") {
      return url;
    }

    return "New tab";
  }

  function browserTabToPanelTab(tabId, tab) {
    const webContents = tab.view.webContents;
    const url = webContents.getURL();
    const title = webContents.getTitle();
    const isLoading = webContents.isLoading();

    return {
      id: tabId,
      type: "browser",
      label: getBrowserTabLabel(title, url),
      url,
      favicon: tab.favicon ?? null,
      status: isLoading ? "loading" : "ready",
      canGoBack: webContents.canGoBack(),
      canGoForward: webContents.canGoForward(),
      ownerSessionId: registry.ownerOf(tabId),
    };
  }

  function listBrowserTabs() {
    return registry
      .list()
      .map(({ tabId }) => {
        const tab = browserTabs.get(tabId);
        if (!tab || tab.view.webContents.isDestroyed()) return null;
        return browserTabToPanelTab(tabId, tab);
      })
      .filter(Boolean);
  }

  function browserStatePayload() {
    return {
      activeTabId: registry.onScreenTabId(),
      activeTabIdByOwner: registry.activeTabIdByOwner(),
      visibleSessionId: registry.visibleSessionId(),
      tabs: listBrowserTabs(),
    };
  }

  function browserTabUrl(tab) {
    const url = tab?.view?.webContents?.getURL?.();
    return typeof url === "string" && url && url !== "about:blank" ? url : null;
  }

  function isHttpUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  function normalizeMenuOverlayPoint(point) {
    if (!point || typeof point !== "object") {
      return { x: 0, y: 0 };
    }
    const x = Number(point.x);
    const y = Number(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { x: 0, y: 0 };
    }
    return { x: Math.round(x), y: Math.round(y) };
  }

  function menuOverlayBounds(point) {
    const [contentWidth, contentHeight] = window()?.getContentSize?.() ?? [MENU_OVERLAY_WIDTH, MENU_OVERLAY_HEIGHT];
    return {
      x: Math.min(Math.max(point.x, 0), Math.max(contentWidth - MENU_OVERLAY_WIDTH - 4, 0)),
      y: Math.min(Math.max(point.y, 0), Math.max(contentHeight - MENU_OVERLAY_HEIGHT - 4, 0)),
      width: MENU_OVERLAY_WIDTH,
      height: MENU_OVERLAY_HEIGHT,
    };
  }

  function menuOverlayUrl() {
    const currentUrl = window()?.webContents?.getURL?.();
    if (currentUrl && /^https?:\/\//i.test(currentUrl)) {
      return new URL(MENU_OVERLAY_HTML, currentUrl).toString();
    }
    return null;
  }

  async function loadMenuOverlayRenderer(view) {
    const devUrl = menuOverlayUrl();
    if (devUrl) {
      await view.webContents.loadURL(devUrl);
      return;
    }

    const packagedOverlayPath = path.join(process.resourcesPath, "app-dist", MENU_OVERLAY_HTML);
    const devOverlayPath = path.resolve(__dirname, "../../app/dist", MENU_OVERLAY_HTML);
    await view.webContents.loadFile(app.isPackaged ? packagedOverlayPath : devOverlayPath);
  }

  async function ensureMenuOverlayView() {
    if (menuOverlayView && !menuOverlayView.webContents.isDestroyed()) {
      return menuOverlayView;
    }

    const view = new WebContentsView({
      webPreferences: {
        // Electron only runs ESM preload scripts reliably with sandbox disabled.
        // Keep the bridge isolated and node-free for the React overlay document.
        backgroundThrottling: false,
        sandbox: false,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, "menu-overlay-preload.mjs"),
      },
    });
    view.setBackgroundColor?.("#00000000");
    view.setVisible?.(false);
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) resetMenuOverlayReady();
    });
    view.webContents.once("destroyed", () => {
      if (menuOverlayView === view) {
        menuOverlayView = null;
        menuOverlayRequest = null;
        resetMenuOverlayReady({ resolvePending: true });
      }
    });

    menuOverlayView = view;
    resetMenuOverlayReady({ resolvePending: true });
    await loadMenuOverlayRenderer(view);
    return view;
  }

  function hideMenuOverlay() {
    const view = menuOverlayView;
    const mainWindow = window();
    menuOverlayShowSerial += 1;
    menuOverlayRequest = null;
    if (!view || !mainWindow) return;
    view.setVisible?.(false);
    try {
      if (mainWindow.contentView.children.includes(view)) {
        mainWindow.contentView.removeChildView(view);
      }
    } catch {
      // already removed
    }
  }

  function bringMenuOverlayToTop(view) {
    const mainWindow = window();
    if (!mainWindow) return;
    try {
      if (mainWindow.contentView.children.includes(view)) {
        mainWindow.contentView.removeChildView(view);
      }
    } catch {
      // already removed
    }
    mainWindow.contentView.addChildView(view);
  }

  function tabMenuRequest(tab, point) {
    const url = browserTabUrl(tab);
    return {
      id: `tab-menu:${tab.tabId}:${Date.now()}`,
      source: "tab",
      tabId: tab.tabId,
      url,
      bounds: menuOverlayBounds(normalizeMenuOverlayPoint(point)),
      items: [
        { id: "copy-url", label: "Copy URL", iconName: "copy", disabled: !url },
        { id: "open-external", label: "Open in Browser", iconName: "external", disabled: !(url && isHttpUrl(url)) },
        { id: "close-tab", label: "Close Tab", iconName: "close", separatorBefore: true },
        { id: "close-all-tabs", label: "Close All Tabs", iconName: "close" },
      ],
    };
  }

  async function showBrowserTabContextMenu(tabId, point) {
    const tab = getBrowserTab(String(tabId ?? ""));
    if (!window() || !tab || tab.view.webContents.isDestroyed()) return;

    const showSerial = menuOverlayShowSerial + 1;
    menuOverlayShowSerial = showSerial;
    const request = tabMenuRequest(tab, point ? scaleRendererPoint(point) : point);
    const view = await ensureMenuOverlayView();
    if (showSerial !== menuOverlayShowSerial || menuOverlayView !== view) return;
    menuOverlayRequest = request;
    view.setBounds(request.bounds);
    view.setVisible?.(true);
    bringMenuOverlayToTop(view);
    const ready = await waitForMenuOverlayReady(view);
    if (showSerial !== menuOverlayShowSerial || menuOverlayRequest !== request || menuOverlayView !== view) return;
    if (!ready) {
      console.warn("[menu-overlay] renderer did not signal readiness before show");
    }
    view.webContents.send("openwork:menu-overlay:show", {
      id: request.id,
      source: request.source,
      items: request.items,
    });
    view.webContents.focus();
  }

  function handleMenuOverlayChoice(payload) {
    if (!payload || payload.requestId !== menuOverlayRequest?.id) return;
    const request = menuOverlayRequest;
    const tab = getBrowserTab(request.tabId);
    hideMenuOverlay();

    switch (payload.itemId) {
      case "copy-url":
        if (request.url) clipboard.writeText(request.url);
        break;
      case "open-external":
        if (request.url && isHttpUrl(request.url)) {
          runDetachedTask("open browser tab externally", () => shell.openExternal(request.url));
        }
        break;
      case "close-tab":
        if (tab) closeBrowserTab(tab.tabId);
        break;
      case "close-all-tabs":
        closeAllBrowserTabs();
        break;
    }
  }

  function resolveBrowserProxyInput(input) {
    const raw = String(input ?? "").trim();
    const envMatch = raw.match(/^env:([A-Za-z0-9_]+)$/i);
    if (!envMatch) return raw;
    const key = `OPENWORK_BROWSER_PROXY_${envMatch[1].toUpperCase()}`;
    const value = String(process.env[key] ?? "").trim();
    if (!value) throw new Error(`No proxy configured: set the ${key} environment variable to a proxy URL.`);
    return value;
  }

  function parseBrowserProxyInput(input) {
    const raw = resolveBrowserProxyInput(input);
    if (!raw) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
    let url;
    try {
      url = new URL(withScheme);
    } catch {
      throw new Error(`Invalid proxy URL: ${raw}`);
    }
    if (!url.hostname || !url.port) {
      throw new Error("Proxy must include host and port, e.g. http://user:pass@host:8080 or socks5://host:1080.");
    }
    const scheme = url.protocol.replace(/:$/, "").toLowerCase();
    return {
      rules: `${scheme}://${url.hostname}:${url.port}`,
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    };
  }

  function browserProxyState() {
    return {
      proxy: browserProxy
        ? { rules: browserProxy.rules, authenticated: Boolean(browserProxy.username) }
        : null,
    };
  }

  async function setBrowserProxy(proxyInput) {
    const parsed = parseBrowserProxyInput(proxyInput);
    const browserSession = browserSessionInstance();
    if (parsed) {
      await browserSession.setProxy({ proxyRules: parsed.rules, proxyBypassRules: "<local>" });
    } else {
      await browserSession.setProxy({ mode: "system" });
    }
    browserProxy = parsed;
    // Drop keep-alive connections so existing tabs cannot bypass the new proxy.
    await browserSession.closeAllConnections();
    return browserProxyState();
  }

  app.on("login", (event, _webContents, _details, authInfo, callback) => {
    if (!authInfo?.isProxy || !browserProxy?.username) return;
    event.preventDefault();
    callback(browserProxy.username, browserProxy.password);
  });

  function recordBlockedNavigation(tab, blocked) {
    tab.blockedNavigationCount = (tab.blockedNavigationCount || 0) + 1;
    tab.lastBlockedNavigation = blocked;
  }

  /**
   * A page asked for a new tab or window (target="_blank", window.open). It
   * opens beside its parent, in the same conversation and signed-in session.
   * It used to go to the system browser, which the agent could neither see
   * nor drive.
   * @param {any} parent
   * @param {{ url: string, disposition?: string }} details
   * @returns {import("electron").WindowOpenHandlerResponse}
   */
  function handlePageWindowOpen(parent, { url, disposition }) {
    const target = String(url ?? "");
    if (target && target !== "about:blank" && !isHttpUrl(target) && !target.startsWith("blob:")) {
      // Other schemes (mailto:, meeting links) belong to other applications.
      if (parent.agentControlled && browserScope.get(registry.ownerOf(parent.tabId)) !== "external") {
        recordBlockedNavigation(parent, {
          code: "external_app_blocked",
          message: "That link opens another application, and this conversation is limited to the built-in browser. Continue without it or tell the person.",
        });
      } else {
        runDetachedTask("open page link externally", () => shell.openExternal(target));
      }
      return { action: "deny" };
    }
    const blocked = parent.agentControlled ? browserGuards.blockedNavigation(target) : null;
    if (blocked) {
      recordBlockedNavigation(parent, blocked);
      return { action: "deny" };
    }
    const ownerSessionId = registry.ownerOf(parent.tabId);
    if (registry.tabsFor(ownerSessionId).length >= MAX_TABS_WITH_POPUPS) {
      if (parent.agentControlled) {
        recordBlockedNavigation(parent, {
          code: "too_many_tabs",
          message: "This conversation already has too many open tabs, so the page could not open another one. Use browser_navigate with the link's address, or ask the person to close tabs.",
        });
      }
      return { action: "deny" };
    }
    return {
      action: "allow",
      // The new tab outlives the page that opened it, like in any browser.
      outlivesOpener: true,
      overrideBrowserWindowOptions: { webPreferences: BROWSER_TAB_WEB_PREFERENCES },
      createWindow: (options) => {
        const opened = createBrowserTab("about:blank", {
          select: disposition !== "background-tab",
          initializeBlank: false,
          deferBackground: true,
          ownerSessionId,
          agentControlled: parent.agentControlled,
          pageContents: /** @type {any} */ (options).webContents,
        });
        trackMainNavigation(opened, target);
        parent.openedTabIds = [...(parent.openedTabIds ?? []), opened.tabId];
        taskHost.inheritNavigation(parent.tabId, opened);
        // Chromium is still building this page: attaching to it or emulating
        // its viewport before this callback returns crashes the app.
        setImmediate(() => {
          if (browserTabs.get(opened.tabId) === opened && (!browserViewVisible || registry.surfacingFor(opened.tabId) === "background")) enterBackgroundMode(opened);
        });
        return opened.view.webContents;
      },
    };
  }

  function createBrowserTab(url = "about:blank", { select = true, initializeBlank = true, deferBackground = false, ownerSessionId = null, agentControlled = false, pageContents = null } = {}) {
    ensureCertificateVerifyProc();
    installDownloadCapture();
    const tabId = createBrowserTabId();
    // A tab opened by a page adopts the contents Chromium already created for
    // it, which keeps window.opener, form posts and the shared sign-in.
    const view = pageContents
      ? new WebContentsView({ webContents: pageContents })
      : new WebContentsView({ webPreferences: BROWSER_TAB_WEB_PREFERENCES });
    const tab = { tabId, view, favicon: null, background: false, rendererGone: false, webMcpRevision: 0, agentControlled };
    browserTabs.set(tabId, tab);
    registry.add({ tabId, ownerSessionId });
    // Load about:blank immediately to preempt persistent-session restore.
    // Cookies live on the session object, not the document — they survive this.
    // Callers that load their own page synchronously opt out, because this
    // queued navigation would otherwise abort theirs.
    if (initializeBlank) {
      runDetachedTask("initialize browser tab", () => view.webContents.loadURL("about:blank"));
    }
    view.webContents.setWindowOpenHandler((details) => handlePageWindowOpen(tab, details));
    // A click, form or page script can make any frame navigate. Agent tabs
    // never reach known destructive SEI actions; the attempt is recorded so
    // the action receipt can explain that nothing happened.
    view.webContents.on("will-frame-navigate", (details) => {
      if (!tab.agentControlled) return;
      const blocked = browserGuards.blockedNavigation(details?.url);
      if (!blocked) return;
      try { details.preventDefault(); } catch { /* already cancelled */ }
      recordBlockedNavigation(tab, blocked);
    });
    view.webContents.on("will-redirect", (_event, targetUrl, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return;
      trackMainNavigation(tab, String(targetUrl ?? ""));
    });
    view.webContents.on("did-start-navigation", (_event, targetUrl, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return;
      const target = String(targetUrl ?? "");
      tab.webMcpRevision += 1;
      taskHost.invalidate(tabId);
      trackMainNavigation(tab, target);
      // data: loads are internal plumbing (CDP target-marker pages), not
      // user-visible navigations — don't surface the panel for them.
      if (target === "about:blank" || target.startsWith("data:")) return;
      // Intercept openwork:// deep links (e.g. den-auth handoff grants) so
      // in-app browser auth works without the system protocol handler.
      if (
        target.startsWith("rocket://") || target.startsWith("rocket-dev://")
        || target.startsWith("openwork://") || target.startsWith("openwork-dev://")
      ) {
        if (typeof onDeepLink === "function") {
          onDeepLink([target]);
        }
        // Navigate the tab to about:blank to prevent the custom-scheme load
        // from erroring, then hide the panel. Avoid closing the tab
        // synchronously during a navigation event to prevent renderer crashes.
        setTimeout(() => {
          try {
            if (!view.webContents.isDestroyed()) {
              runDetachedTask("clear completed browser handoff", () => view.webContents.loadURL("about:blank"));
            }
            hideBrowserView();
          } catch { /* tab already gone */ }
        }, 200);
        return;
      }
      // Agent-driven CDP navigation can target a tab whose view is detached.
      // If the tab's conversation is on screen, bring the tab on screen,
      // otherwise navigation "succeeds" while the visible tab stays on
      // about:blank (#2015). A tab that belongs to another conversation only
      // becomes that conversation's active tab: it must never steal the
      // screen from what the user is reading.
      const surfacing = registry.surfacingFor(tabId);
      if (surfacing === "foreground" && registry.onScreenTabId() !== tabId) {
        try {
          selectBrowserTab(tabId);
        } catch {
          // The tab may be mid-close; the panel-opened event below still fires.
        }
      } else if (surfacing === "background") {
        registry.select(tabId);
        sendBrowserState();
      }
      sendToRenderer("openwork:browser:panel-opened", { ownerSessionId: registry.ownerOf(tabId) });
    });
    view.webContents.on("did-navigate", () => {
      tab.pendingMainNavigation = null;
      sendBrowserState();
    });
    view.webContents.on("did-navigate-in-page", () => sendBrowserState());
    view.webContents.on("page-title-updated", () => sendBrowserState());
    view.webContents.on("page-favicon-updated", (_event, favicons) => {
      tab.favicon = Array.isArray(favicons) ? favicons[0] ?? null : null;
      sendBrowserState();
    });
    view.webContents.on("did-start-loading", () => sendBrowserState());
    view.webContents.on("did-stop-loading", () => sendBrowserState());
    view.webContents.on("render-process-gone", () => {
      tab.rendererGone = true;
      tab.webMcpRevision += 1;
      taskHost.invalidate(tabId);
      // Detaching is safe even when there is no renderer; emulating it is not.
      if (view.webContents.debugger.isAttached()) view.webContents.debugger.detach();
      sendBrowserState();
    });
    view.webContents.on("dom-ready", () => {
      if (!tab.rendererGone) return;
      tab.rendererGone = false;
      if (tab.background) emulateBackgroundTab(tab);
      else resetViewportEmulation(view);
      sendBrowserState();
    });
    view.webContents.on("focus", () => resetViewportEmulation(view));
    // Pages opened by another page may close themselves (window.close()), so
    // this has to leave the panel exactly as closing the tab by hand would.
    view.webContents.once("destroyed", () => {
      if (browserTabs.get(tabId) === tab) closeBrowserTab(tabId);
    });
    if (registry.surfacingFor(tabId) === "background") {
      // Silent: the owner is not on screen. Keep the page real while unseen.
      if (select) registry.select(tabId);
      if (!deferBackground) enterBackgroundMode(tab);
      sendBrowserState();
    } else if (select || !registry.onScreenTabId()) {
      selectBrowserTab(tabId);
    } else {
      sendBrowserState();
    }
    const finalUrl = normalizeBrowserUrl(url, "about:blank");
    if (finalUrl !== "about:blank") {
      trackMainNavigation(tab, finalUrl);
      runDetachedTask("navigate new browser tab", () => view.webContents.loadURL(finalUrl));
    }
    return tab;
  }

  function detachBrowserView(view) {
    const mainWindow = window();
    if (!mainWindow || !view) return;
    try {
      if (mainWindow.contentView.children.includes(view)) {
        mainWindow.contentView.removeChildView(view);
      }
    } catch {
      // already removed
    }
  }

  // A tab whose conversation is not on screen must still behave like a real
  // page for the agent driving it: lay out at a real viewport, accept typing as
  // a focused page, and paint so CDP screenshots work. Chromium only paints a
  // page it considers visible, so the view keeps a one-pixel presence in the
  // window corner (under the rounded-corner mask) while a DevTools session of
  // ours emulates a full viewport and focus. Both are undone when the tab
  // returns to the screen. This is the headless-browser recipe applied to a
  // headful window.
  function enterBackgroundMode(tab) {
    if (!tab) return;
    const webContents = tab.view.webContents;
    if (webContents.isDestroyed()) return;
    // Re-assert the corner presence every time, even for a tab already marked
    // background: a stale setBounds call must never leave an off-screen page
    // painted over the panel after a conversation switch.
    const mainWindow = window();
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.contentView.children.includes(tab.view)) {
        mainWindow.contentView.addChildView(tab.view);
      }
      tab.view.setBounds({ ...BACKGROUND_TAB_PRESENCE_BOUNDS });
    }
    if (tab.background) return;
    tab.background = true;
    emulateBackgroundTab(tab);
  }

  function canEmulate(tab) {
    return Boolean(tab && !tab.rendererGone && !tab.view.webContents.isDestroyed() && !tab.view.webContents.isCrashed());
  }

  function emulateBackgroundTab(tab) {
    const webContents = tab.view.webContents;
    const cdp = webContents.debugger;
    runDetachedTask("emulate background browser tab", async () => {
      if (!canEmulate(tab) || !tab.background) return;
      if (!cdp.isAttached()) cdp.attach("1.3");
      for (const { method, params } of backgroundTabEmulationCommands()) {
        if (!canEmulate(tab) || !tab.background) return;
        await cdp.sendCommand(method, params);
      }
    });
  }

  function exitBackgroundMode(tab) {
    if (!tab || !tab.background) return;
    tab.background = false;
    const webContents = tab.view.webContents;
    detachBrowserView(tab.view);
    if (webContents.isDestroyed()) return;
    const cdp = webContents.debugger;
    if (!cdp.isAttached()) return;
    runDetachedTask("restore foreground browser tab", async () => {
      try {
        for (const { method, params } of foregroundTabEmulationCommands()) {
          if (!canEmulate(tab) || tab.background) return;
          await cdp.sendCommand(method, params);
        }
      } finally {
        if (!webContents.isDestroyed() && !tab.background && cdp.isAttached()) cdp.detach();
      }
    });
  }

  /** Re-evaluate every tab after the on-screen conversation changed. */
  function applySurfacing() {
    for (const tab of browserTabs.values()) {
      // Ownership decides which conversation may surface, but no tab may take
      // the screen while the on-screen conversation's panel is not showing the
      // browser. Without this, switching conversations could leave the
      // previous panel's native view painted over the new one.
      if (!browserViewVisible || registry.surfacingFor(tab.tabId) === "background") {
        enterBackgroundMode(tab);
      } else {
        exitBackgroundMode(tab);
      }
    }
  }

  /**
   * Track which conversation is on screen.
   * @param {string | null} sessionId
   * @param {{ browserVisible?: boolean }} [options] - `browserVisible` is the
   *   renderer's authoritative report of whether that conversation's side
   *   panel is currently showing a browser tab. Without it the main process
   *   would guess from tab ownership alone and could show a browser for a
   *   panel that is displaying files, an artifact, or nothing at all.
   */
  function setVisibleSession(sessionId, { browserVisible } = {}) {
    const previous = registry.visibleSessionId();
    const next = registry.setVisibleSession(sessionId);
    const explicitVisibility = typeof browserVisible === "boolean" ? browserVisible : null;
    if (next === previous && explicitVisibility === null) return next;
    hideMenuOverlay();
    if (explicitVisibility === false) {
      // The new panel is not showing a browser: keep every native view off
      // screen until the renderer's own show() call proves otherwise.
      hideBrowserView();
    } else if (explicitVisibility === true) {
      browserViewVisible = true;
    }
    applySurfacing();
    if (browserViewVisible) attachActiveBrowserView();
    sendBrowserState();
    return next;
  }

  // The renderer reports bounds in CSS pixels, which Electron scales by the main
  // window's zoom factor. Read the factor from the webContents at apply time so
  // the conversion is always correct, no matter how the zoom was changed
  // (shortcuts, native menu, or Chromium's persisted per-origin zoom).
  function mainWindowZoomFactor() {
    try {
      const factor = window()?.webContents.getZoomFactor();
      return typeof factor === "number" && factor > 0 ? factor : 1;
    } catch {
      return 1;
    }
  }

  function scaleRendererBounds(bounds) {
    const zoom = mainWindowZoomFactor();
    // Round edges (not width/height) so the far edge has no sub-pixel seam.
    const x = Math.round(bounds.x * zoom);
    const y = Math.round(bounds.y * zoom);
    return {
      x,
      y,
      width: Math.round((bounds.x + bounds.width) * zoom) - x,
      height: Math.round((bounds.y + bounds.height) * zoom) - y,
    };
  }

  function scaleRendererPoint(point) {
    const zoom = mainWindowZoomFactor();
    return { x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) };
  }

  // Automation clients (docs shots, screenshot skills, Playwright) attach to a
  // tab over CDP and emulate a viewport with Emulation.setDeviceMetricsOverride.
  // Chromium keeps that emulated size after the client disconnects, so the page
  // keeps laying out for e.g. 1440x900 inside a 400px panel and shows up
  // clipped. Only a DevTools session that owns an override can drop it: take a
  // brief session of our own, set a disabled (zero) override, then clear it.
  // Call this on user-driven moments only — panel show, tab select, focus —
  // so a capture in progress is not disturbed by background navigation.
  function resetViewportEmulation(view) {
    const webContents = view?.webContents;
    const tab = tabForView(view);
    if (!webContents || !canEmulate(tab)) return;
    // A background tab's viewport is ours on purpose; it is restored when the
    // tab comes back on screen.
    if (tab.background) return;
    const cdp = webContents.debugger;
    if (cdp.isAttached()) return;
    runDetachedTask("reset browser viewport emulation", async () => {
      if (!canEmulate(tab) || tab.background || cdp.isAttached()) return;
      cdp.attach("1.3");
      try {
        if (!canEmulate(tab) || tab.background) return;
        await cdp.sendCommand("Emulation.setDeviceMetricsOverride", {
          width: 0,
          height: 0,
          deviceScaleFactor: 0,
          mobile: false,
        });
        if (canEmulate(tab) && !tab.background) await cdp.sendCommand("Emulation.clearDeviceMetricsOverride");
      } finally {
        if (!webContents.isDestroyed() && !tab.background && cdp.isAttached()) cdp.detach();
      }
    });
  }

  /** Detach every view that is neither on screen nor a background presence. */
  function detachIdleBrowserViews(keepView = null) {
    for (const tab of browserTabs.values()) {
      if (tab.view !== keepView && !tab.background) detachBrowserView(tab.view);
    }
  }

  function attachActiveBrowserView() {
    const mainWindow = window();
    if (!mainWindow || !browserViewVisible) return;
    const tab = getBrowserTab();
    if (!tab) return;
    exitBackgroundMode(tab);
    detachIdleBrowserViews(tab.view);
    if (!mainWindow.contentView.children.includes(tab.view)) {
      mainWindow.contentView.addChildView(tab.view);
    }
    if (lastBrowserBounds && lastBrowserBounds.width > 0 && lastBrowserBounds.height > 0) {
      tab.view.setBounds(scaleRendererBounds(lastBrowserBounds));
    }
  }

  function selectBrowserTab(tabId) {
    const tab = browserTabs.get(tabId);
    if (!tab) throw new Error(`Unknown browser tab: ${tabId}`);
    hideMenuOverlay();
    const previousView = getActiveBrowserView();
    registry.select(tabId);
    if (registry.surfacingFor(tabId) === "foreground") {
      if (previousView && previousView !== tab.view && !tabForView(previousView)?.background) {
        detachBrowserView(previousView);
      }
      attachActiveBrowserView();
    }
    sendBrowserState();
    return tab;
  }

  function closeBrowserTab(tabId = registry.onScreenTabId(), { deferNativeClose = false } = {}) {
    const tab = getBrowserTab(tabId);
    if (!tab) return null;
    if (menuOverlayRequest?.tabId === tabId) hideMenuOverlay();
    const wasOnScreen = registry.onScreenTabId() === tabId;
    tab.background = false;
    taskHost.invalidate(tabId, { closed: true });
    detachBrowserView(tab.view);
    browserTabs.delete(tabId);
    void browserDownloads.discardTab(tabId);
    const removed = registry.remove(tabId);
    if (wasOnScreen) {
      if (registry.onScreenTabId()) {
        attachActiveBrowserView();
      } else {
        hideBrowserView();
      }
    }
    if (removed && !removed.ownerHasTabs) {
      sendToRenderer("openwork:browser:panel-closed", { ownerSessionId: removed.tab.ownerSessionId });
    }
    const closeContents = () => {
      try { if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close(); } catch { /* already destroyed */ }
    };
    if (deferNativeClose) setImmediate(closeContents);
    else closeContents();
    sendBrowserState();
    return tabId;
  }

  function closeAllBrowserTabs() {
    const closedTabIds = registry.list().map((tab) => tab.tabId);
    if (closedTabIds.length === 0) return [];
    hideMenuOverlay();
    const tabsToClose = closedTabIds
      .map((tabId) => browserTabs.get(tabId))
      .filter(Boolean);
    const owners = new Set(closedTabIds.map((tabId) => registry.ownerOf(tabId)));
    for (const tab of tabsToClose) tab.background = false;
    hideBrowserView();
    browserTabs.clear();
    registry.clear();
    for (const tabId of closedTabIds) void browserDownloads.discardTab(tabId);
    for (const tab of tabsToClose) {
      try { tab.view.webContents.close(); } catch { /* already destroyed */ }
    }
    for (const ownerSessionId of owners) {
      sendToRenderer("openwork:browser:panel-closed", { ownerSessionId });
    }
    sendBrowserState();
    return closedTabIds;
  }

  function reorderBrowserTabs(tabIds) {
    registry.reorder(tabIds);
    sendBrowserState();
    return listBrowserTabs();
  }

  function sendBrowserState() {
    sendToRenderer("openwork:browser:state", browserStatePayload());
  }

  /**
   * Attach the browser view to the main window.
   * @param {object} bounds — { x, y, width, height }
   * @param {object} [opts]
   * @param {boolean} [opts.preloadDefault=false] - load default URL if the view has no URL
   * @param {boolean} [opts.ensureTab=false] - create a blank tab if needed
   * @param {string | null} [opts.sessionId] - the conversation whose panel is showing
   */
  function attachBrowserView(bounds, { preloadDefault = false, ensureTab = false, sessionId } = {}) {
    if (!window()) return;
    lastBrowserBounds = bounds;
    browserViewVisible = true;
    if (sessionId !== undefined) {
      const previous = registry.visibleSessionId();
      if (registry.setVisibleSession(sessionId) !== previous) applySurfacing();
    }
    if (ensureTab && !registry.onScreenTabId()) {
      createBrowserTab("about:blank", { ownerSessionId: registry.visibleSessionId() });
    }
    const view = getActiveBrowserView();
    attachActiveBrowserView();
    if (bounds.width > 0 && bounds.height > 0) {
      view?.setBounds(scaleRendererBounds(bounds));
    }
    resetViewportEmulation(view);
    const url = view?.webContents.getURL();
    if (preloadDefault && (!url || url === "about:blank")) {
      runDetachedTask("load browser default page", () => view?.webContents.loadURL(BROWSER_DEFAULT_URL));
    }
    sendBrowserState();
  }

  function hideBrowserView() {
    hideMenuOverlay();
    browserViewVisible = false;
    if (!window()) return;
    detachIdleBrowserViews();
  }

  function destroyBrowserView() {
    hideBrowserView();
    const overlayView = menuOverlayView;
    menuOverlayView = null;
    menuOverlayRequest = null;
    try { overlayView?.webContents.close(); } catch { /* already destroyed */ }
    const openTabIds = [...browserTabs.keys()];
    for (const tab of browserTabs.values()) {
      tab.background = false;
      detachBrowserView(tab.view);
      try { tab.view.webContents.close(); } catch { /* already destroyed */ }
    }
    browserTabs.clear();
    for (const tabId of openTabIds) void browserDownloads.discardTab(tabId);
    registry.clear();
    lastBrowserBounds = null;
    sendBrowserState();
  }

  function normalizeSessionId(value) {
    return typeof value === "string" && value.trim() ? value : null;
  }

  function registerIpc(ipcMain) {
    ipcMain.handle("openwork:browser:show", (_event, bounds, sessionId) => (
      attachBrowserView(bounds, sessionId === undefined ? {} : { sessionId: normalizeSessionId(sessionId) })
    ));
    ipcMain.handle("openwork:browser:hide", () => hideBrowserView());
    ipcMain.handle("openwork:browser:setVisibleSession", (_event, sessionId, options) => (
      setVisibleSession(
        normalizeSessionId(sessionId),
        options && typeof options === "object"
          ? { browserVisible: options.browserVisible }
          : {},
      )
    ));
    ipcMain.handle("openwork:browser:openUrl", (_event, url, provider, options) => (
      openBrowserUrlForAutomation(url, provider, {
        ownerSessionId: normalizeSessionId(options && typeof options === "object" ? options.sessionId : null),
      })
    ));
    ipcMain.handle("openwork:browser:navigate", (_event, url) => {
      const view = getActiveBrowserView()
        ?? createBrowserTab("about:blank", { select: true, ownerSessionId: registry.visibleSessionId() }).view;
      const target = normalizeBrowserUrl(url);
      trackMainNavigation(tabForView(view), target);
      runDetachedTask("navigate browser tab", () => view.webContents.loadURL(target));
    });
    ipcMain.handle("openwork:browser:back", () => {
      const webContents = getActiveWebContents();
      if (webContents?.canGoBack()) webContents.goBack();
    });
    ipcMain.handle("openwork:browser:forward", () => {
      const webContents = getActiveWebContents();
      if (webContents?.canGoForward()) webContents.goForward();
    });
    ipcMain.handle("openwork:browser:reload", () => getActiveWebContents()?.reload());
    ipcMain.handle("openwork:browser:bounds", (_event, bounds) => {
      lastBrowserBounds = bounds;
      const view = getActiveBrowserView();
      if (view && browserViewVisible && bounds.width > 0 && bounds.height > 0) {
        view.setBounds(scaleRendererBounds(bounds));
      }
    });
    ipcMain.handle("openwork:browser:state", () => browserStatePayload());
    ipcMain.handle("openwork:browser:createTab", (_event, url, sessionId) => {
      const target = typeof url === "string" && url.trim() ? url : BROWSER_NEW_TAB_URL;
      const ownerSessionId = sessionId === undefined ? registry.visibleSessionId() : normalizeSessionId(sessionId);
      const tab = createBrowserTab(target, { select: true, ownerSessionId });
      return { tabId: tab.tabId };
    });
    ipcMain.handle("openwork:browser:closeTab", (_event, tabId) => closeBrowserTab(tabId == null ? undefined : String(tabId)));
    ipcMain.handle("openwork:browser:closeAllTabs", () => closeAllBrowserTabs());
    ipcMain.handle("openwork:browser:selectTab", (_event, tabId) => {
      const tab = selectBrowserTab(String(tabId ?? ""));
      resetViewportEmulation(tab.view);
      return tab.tabId;
    });
    ipcMain.handle("openwork:browser:reorderTabs", (_event, tabIds) => reorderBrowserTabs(tabIds));
    ipcMain.handle("openwork:browser:listTabs", () => listBrowserTabs());
    ipcMain.handle("openwork:browser:setProxy", (_event, proxy) => setBrowserProxy(proxy));
    ipcMain.handle("openwork:browser:getProxy", () => browserProxyState());
    ipcMain.handle("openwork:browser:tabContextMenu", (_event, tabId, point) => showBrowserTabContextMenu(tabId, point));
    ipcMain.handle("openwork:browser:destroy", () => destroyBrowserView());
    ipcMain.handle("openwork:browser:getScope", (_event, sessionId) => browserScope.get(sessionId));
    ipcMain.handle("openwork:browser:setScope", (_event, sessionId, scope) => {
      const next = browserScope.set(sessionId, scope);
      sendToRenderer("openwork:browser:scope-changed", { sessionId, scope: next });
      return next;
    });
    ipcMain.handle("openwork:browserGuards:get", () => ({
      path: guardConfigPath,
      config: currentGuardConfig,
    }));
    ipcMain.handle("openwork:browserGuards:save", async (_event, config) => {
      if (!guardConfigPath) throw new Error("The browser guards configuration file is unavailable.");
      const saved = await saveBrowserGuardConfig(guardConfigPath, config);
      return { path: guardConfigPath, config: applyBrowserGuardConfig(saved) };
    });
    ipcMain.handle("openwork:browserGuards:reset", async () => {
      if (!guardConfigPath) throw new Error("The browser guards configuration file is unavailable.");
      const restored = await resetBrowserGuardConfig(guardConfigPath);
      return { path: guardConfigPath, config: applyBrowserGuardConfig(restored) };
    });
    ipcMain.on("openwork:menu-overlay:ready", (event) => {
      if (event.sender !== menuOverlayView?.webContents) return;
      markMenuOverlayReady(menuOverlayView);
    });
    ipcMain.on("openwork:menu-overlay:choose", (event, payload) => {
      if (event.sender !== menuOverlayView?.webContents) return;
      handleMenuOverlayChoice(payload);
    });
    ipcMain.on("openwork:menu-overlay:close", (event, payload) => {
      if (event.sender !== menuOverlayView?.webContents) return;
      if (payload?.requestId && payload.requestId !== menuOverlayRequest?.id) return;
      hideMenuOverlay();
    });
    ipcMain.on("openwork:menu-overlay:dismiss", (event) => {
      if (event.sender === menuOverlayView?.webContents) return;
      hideMenuOverlay();
    });
  }

  return {
    destroy: destroyBrowserView,
    isMainWindowAllowedNavigation,
    registerIpc,
    browserTask: taskHost.request,
    browserScope: (sessionId) => browserScope.get(sessionId),
    routeBlockedMainWindowNavigation,
  };
}
