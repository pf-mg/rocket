import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { register } from "node:module";
import os, { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

// browser-panel.mjs imports "electron" at module scope. Resolve that specifier
// to an in-memory stub so the panel's tab and view bookkeeping can run under
// plain Node.
const electronStub = `
export const app = {
  listeners: new Map(),
  paths: {},
  getPath(name) { return this.paths[name] ?? "/tmp"; },
  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(handler);
  },
  emit(event, ...args) {
    for (const handler of this.listeners.get(event) ?? []) handler(...args);
  },
};
export const clipboard = { writeText() {} };
export const dialog = {
  calls: [],
  nextResponse: 0,
  async showMessageBox(...args) {
    this.calls.push(args);
    return { response: this.nextResponse };
  },
};
const browserSession = {
  verifyProc: null,
  listeners: new Map(),
  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(handler);
  },
  emit(event, ...args) {
    for (const handler of this.listeners.get(event) ?? []) handler({}, ...args);
  },
  setCertificateVerifyProc(proc) { this.verifyProc = proc; },
  async setProxy() {},
  async closeAllConnections() {},
};
export const session = { fromPartition() { return browserSession; } };
export const shell = { opened: [], openExternal(url) { this.opened.push(url); return Promise.resolve(); } };
export class WebContentsView {
  constructor(options = {}) {
    this.options = options;
    const listeners = new Map();
    let attached = false;
    this.bounds = { x: 0, y: 0, width: 0, height: 0 };
    this.webContents = {
      url: "about:blank",
      debugger: {
        commands: [],
        isAttached: () => attached,
        attach() { attached = true; },
        detach() { attached = false; },
        async sendCommand(method, params) { this.commands.push({ method, params }); },
      },
      on(event, handler) { listeners.set(event, handler); },
      once(event, handler) { listeners.set(event, handler); },
      emit(event, ...args) { if (event === "render-process-gone") this.crashed = true; if (event === "dom-ready") this.crashed = false; if (event === "will-frame-navigate") { listeners.get(event)?.(...args); return; } listeners.get(event)?.(null, ...args); },
      setWindowOpenHandler(handler) { this.windowOpenHandler = handler; },
      isDestroyed() { return false; },
      isCrashed() { return Boolean(this.crashed); },
      getURL() { return this.url; },
      getTitle() { return ""; },
      isLoading() { return false; },
      canGoBack() { return false; },
      canGoForward() { return false; },
      loadURL(url) { this.url = url; if (globalThis.__electronDownloadOnLoad) return globalThis.__electronDownloadOnLoad(this, url); return url.includes("slow.example") ? new Promise(() => {}) : Promise.resolve(); },
      focus() {},
      close() { this.closed = true; },
    };
  }
  setBounds(bounds) { this.bounds = bounds; }
  getBounds() { return this.bounds; }
}
`;

const hooks = `
const stub = ${JSON.stringify(electronStub)};
export function resolve(specifier, context, next) {
  if (specifier === "electron") return { url: "electron-stub:main", shortCircuit: true };
  return next(specifier, context);
}
export function load(url, context, next) {
  if (url === "electron-stub:main") return { format: "module", source: stub, shortCircuit: true };
  return next(url, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const electron = await import("electron");
const { createBrowserPanel } = await import("./browser-panel.mjs");

const PANEL_BOUNDS = { x: 800, y: 40, width: 400, height: 900 };
const RESET_SEQUENCE = [
  { method: "Emulation.setDeviceMetricsOverride", params: { width: 0, height: 0, deviceScaleFactor: 0, mobile: false } },
  { method: "Emulation.clearDeviceMetricsOverride", params: undefined },
];

/** @param {{ getAuthorizedRoots?: () => Promise<string[]>, guardConfig?: any, guardConfigPath?: string | null, scopePath?: string | null }} [options] */
function createPanel(remoteDebugPort = 0, options = {}) {
  const getAuthorizedRoots = options.getAuthorizedRoots;
  const guardConfig = options.guardConfig;
  const guardConfigPath = options.guardConfigPath;
  const scopePath = options.scopePath;
  const children = [];
  const sent = [];
  const mainWindow = {
    contentView: {
      children,
      addChildView(view) { children.push(view); },
      removeChildView(view) { children.splice(children.indexOf(view), 1); },
    },
    webContents: { getZoomFactor: () => 1, isDestroyed: () => false, send(channel, payload) { sent.push({ channel, payload }); } },
    isDestroyed: () => false,
  };
  const handlers = new Map();
  const ipcMain = {
    handle(channel, handler) { handlers.set(channel, handler); },
    on(channel, handler) { handlers.set(channel, handler); },
  };
  const panel = createBrowserPanel({ getWindow: () => mainWindow, remoteDebugPort, onDeepLink: () => {}, getAuthorizedRoots, guardConfig, guardConfigPath, scopePath });
  panel.registerIpc(ipcMain);
  const invoke = (channel, ...args) => handlers.get(channel)(null, ...args);
  // The on-screen tab is the attached view with real panel bounds; background
  // presences are attached too, but only ever one pixel large.
  const onScreen = () => children.find((view) => view.getBounds().width > 1) ?? null;
  const commands = (view) => view.webContents.debugger.commands;
  const messages = (channel) => sent.filter((entry) => entry.channel === channel).map((entry) => entry.payload);
  return { invoke, onScreen, commands, children, messages, panel };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function waitFor(predicate, attempts = 20) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  assert.fail("condition was not met in time");
}

test("agent opens a conversation-owned tab with CDP closed, while manual navigation still works", async () => {
  const { invoke, panel, children } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  const result = await invoke("openwork:browser:openUrl", "https://agent.example", "builtin", { sessionId: "A" });
  assert.equal(result.ok, true);
  assert.equal(children[0].webContents.getURL(), "https://agent.example/");
  assert.equal(result.browser_url, undefined);
  assert.equal(invoke("openwork:browser:state").tabs[0].ownerSessionId, "A");
  const foreign = await panel.browserTask({ sessionId: "B", operation: "observe", args: { tabId: result.tabId } });
  assert.equal(foreign.code, "wrong_conversation");
  panel.routeBlockedMainWindowNavigation("https://manual.example");
  await flush();
  assert.equal(invoke("openwork:browser:state").tabs.length, 2);
});

test("canceling an unfinished agent navigation revokes the tab before closing its native view", async () => {
  const { invoke, panel, children } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  const controller = new AbortController();
  const pending = panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://slow.example" } }, { signal: controller.signal });
  await flush();
  const view = children[0];
  assert.ok(view);
  controller.abort();
  assert.equal(invoke("openwork:browser:state").tabs.length, 0);
  assert.equal(Boolean(view.webContents.closed), false);
  await pending;
  await flush();
  assert.equal(view.webContents.closed, true);
});

test("showing the panel sizes the active tab and resets viewport emulation left on it", async () => {
  const { invoke, onScreen, commands } = createPanel();
  invoke("openwork:browser:createTab", "https://example.com");
  assert.equal(onScreen(), null, "a tab created while the panel is hidden stays off screen");

  invoke("openwork:browser:show", PANEL_BOUNDS);
  await flush();

  const view = onScreen();
  assert.ok(view, "the active tab is attached to the window");
  assert.deepEqual(view.getBounds(), PANEL_BOUNDS);
  assert.deepEqual(commands(view), RESET_SEQUENCE);
  assert.equal(view.webContents.debugger.isAttached(), false, "the temporary debugger session is released");
});

test("a crashed browser tab is not emulated until it reloads in the background", async () => {
  const { invoke, onScreen, commands, children } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  invoke("openwork:browser:createTab", "https://one.example", "A");
  const view = onScreen();
  await flush();
  commands(view).length = 0;
  view.webContents.emit("render-process-gone");
  invoke("openwork:browser:setVisibleSession", "B");
  await flush();
  assert.deepEqual(commands(view), []);
  assert.ok(children.includes(view));
  view.webContents.emit("dom-ready");
  await flush();
  assert.deepEqual(commands(view), BACKGROUND_SEQUENCE);
});

test("a crashed foreground tab resets its viewport after reload", async () => {
  const { invoke, onScreen, commands } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  invoke("openwork:browser:createTab", "https://one.example", "A");
  const view = onScreen();
  await flush();
  commands(view).length = 0;
  view.webContents.emit("render-process-gone");
  view.webContents.emit("focus");
  await flush();
  assert.deepEqual(commands(view), []);
  view.webContents.emit("dom-ready");
  await flush();
  assert.deepEqual(commands(view), RESET_SEQUENCE);
});

test("selecting a tab from the tab strip resets that tab only", async () => {
  const { invoke, onScreen, commands } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  const first = invoke("openwork:browser:createTab", "https://one.example");
  const firstView = onScreen();
  invoke("openwork:browser:createTab", "https://two.example");
  const secondView = onScreen();
  assert.notEqual(firstView, secondView);
  await flush();
  commands(firstView).length = 0;
  commands(secondView).length = 0;

  invoke("openwork:browser:selectTab", first.tabId);
  await flush();

  assert.equal(onScreen(), firstView);
  assert.deepEqual(commands(firstView), RESET_SEQUENCE);
  assert.deepEqual(commands(secondView), [], "the tab that left the screen is untouched");
});

test("focusing a tab's page resets its viewport emulation unless a debugger is already attached", async () => {
  const { invoke, onScreen, commands } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  invoke("openwork:browser:createTab", "https://example.com");
  const view = onScreen();
  await flush();
  commands(view).length = 0;

  view.webContents.emit("focus");
  await flush();
  assert.deepEqual(commands(view), RESET_SEQUENCE);

  commands(view).length = 0;
  view.webContents.debugger.attach("1.3");
  view.webContents.emit("focus");
  await flush();
  assert.deepEqual(commands(view), [], "an existing debugger session is left alone");
  assert.equal(view.webContents.debugger.isAttached(), true);
});

test("agent navigation that brings a background tab on screen leaves its viewport emulation alone", async () => {
  const { invoke, onScreen, commands } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  invoke("openwork:browser:createTab", "https://one.example");
  const firstView = onScreen();
  invoke("openwork:browser:createTab", "https://two.example");
  assert.notEqual(onScreen(), firstView, "the first tab is in the background");
  await flush();
  commands(firstView).length = 0;

  firstView.webContents.emit("did-start-navigation", "https://one.example/next", false, true);
  await flush();

  assert.equal(onScreen(), firstView, "the navigating tab is brought on screen");
  assert.deepEqual(commands(firstView), [], "a capture viewport set before navigating is preserved");
});

const BACKGROUND_SEQUENCE = [
  { method: "Emulation.setDeviceMetricsOverride", params: { width: 1280, height: 800, deviceScaleFactor: 0, mobile: false } },
  { method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } },
];
const FOREGROUND_SEQUENCE = [
  { method: "Emulation.setFocusEmulationEnabled", params: { enabled: false } },
  { method: "Emulation.clearDeviceMetricsOverride", params: undefined },
];

test("a tab opened for a background conversation loads silently and leaves the visible conversation's tab on screen", async () => {
  const { invoke, onScreen, commands, children, messages } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  invoke("openwork:browser:createTab", "https://a.example", "A");
  const visibleView = onScreen();
  await flush();
  commands(visibleView).length = 0;

  const { tabId } = invoke("openwork:browser:createTab", "https://b.example", "B");
  await flush();

  const state = invoke("openwork:browser:state");
  const backgroundTab = state.tabs.find((tab) => tab.id === tabId);
  const backgroundView = children.find((view) => view !== visibleView);
  assert.equal(onScreen(), visibleView, "the visible conversation keeps its tab on screen");
  assert.equal(state.activeTabId, state.tabs.find((tab) => tab.ownerSessionId === "A").id);
  assert.equal(backgroundTab.ownerSessionId, "B");
  assert.equal(state.activeTabIdByOwner.B, tabId, "the tab is B's active tab, ready for when B is opened");
  assert.deepEqual(backgroundView.getBounds(), { x: 0, y: 0, width: 1, height: 1 }, "a one-pixel presence keeps the page painting");
  assert.deepEqual(commands(backgroundView), BACKGROUND_SEQUENCE, "the page lays out and focuses like a visible one");
  assert.equal(backgroundView.webContents.debugger.isAttached(), true, "our emulation session stays open while unseen");
  assert.deepEqual(commands(visibleView), [], "the visible tab is untouched");
  assert.deepEqual(messages("openwork:browser:panel-opened"), [], "no panel pops for a silent tab until it navigates");
});

test("navigating a background conversation's tab reports its owner instead of taking the screen", async () => {
  const { invoke, onScreen, children, messages } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  invoke("openwork:browser:createTab", "https://a.example", "A");
  const visibleView = onScreen();
  invoke("openwork:browser:createTab", "https://b.example", "B");
  const backgroundView = children.find((view) => view !== visibleView);
  await flush();

  backgroundView.webContents.emit("did-start-navigation", "https://b.example/next", false, true);
  await flush();

  assert.equal(onScreen(), visibleView, "A's tab stays on screen");
  assert.deepEqual(messages("openwork:browser:panel-opened"), [{ ownerSessionId: "B" }]);
});

test("switching to the background conversation swaps its tab on screen and restores a normal viewport", async () => {
  const { invoke, onScreen, commands, children } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  invoke("openwork:browser:createTab", "https://a.example", "A");
  const aView = onScreen();
  invoke("openwork:browser:createTab", "https://b.example", "B");
  const bView = children.find((view) => view !== aView);
  await flush();
  commands(aView).length = 0;
  commands(bView).length = 0;

  invoke("openwork:browser:setVisibleSession", "B");
  await flush();

  assert.equal(onScreen(), bView, "B's tab takes the screen");
  assert.deepEqual(bView.getBounds(), PANEL_BOUNDS);
  assert.deepEqual(commands(bView), FOREGROUND_SEQUENCE, "B's emulation is undone before it is shown");
  assert.equal(bView.webContents.debugger.isAttached(), false, "our session is released for the user-driven reset path");
  assert.deepEqual(commands(aView), BACKGROUND_SEQUENCE, "A's tab now keeps painting in the background");
  assert.deepEqual(aView.getBounds(), { x: 0, y: 0, width: 1, height: 1 });
  const state = invoke("openwork:browser:state");
  assert.equal(state.visibleSessionId, "B");
  assert.equal(state.activeTabId, state.activeTabIdByOwner.B);
});

test("switching to a conversation whose panel is not showing the browser detaches every view", async () => {
  const { invoke, onScreen, children } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  invoke("openwork:browser:createTab", "https://a.example", "A");
  const aView = onScreen();
  invoke("openwork:browser:createTab", "https://b.example", "B");
  const bView = children.find((view) => view !== aView);
  await flush();

  invoke("openwork:browser:setVisibleSession", "B", { browserVisible: false });
  await flush();

  assert.equal(onScreen(), null, "no native view claims the screen while the panel shows files or an artifact");
  assert.deepEqual(bView.getBounds(), { x: 0, y: 0, width: 1, height: 1 }, "B's tab keeps painting in the background");
  assert.deepEqual(aView.getBounds(), { x: 0, y: 0, width: 1, height: 1 }, "A's tab stays a background presence");
  assert.equal(invoke("openwork:browser:state").visibleSessionId, "B");

  invoke("openwork:browser:setVisibleSession", "B", { browserVisible: true });
  await flush();

  assert.equal(onScreen(), bView, "opening the browser panel brings B's tab back on screen");
  assert.deepEqual(bView.getBounds(), PANEL_BOUNDS);
});

test("a background tab never keeps large bounds after its conversation leaves the screen", async () => {
  const { invoke, onScreen, children } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  invoke("openwork:browser:createTab", "https://a.example", "A");
  const aView = onScreen();
  invoke("openwork:browser:createTab", "https://b.example", "B");
  const bView = children.find((view) => view !== aView);
  await flush();

  invoke("openwork:browser:setVisibleSession", "B", { browserVisible: true });
  await flush();
  assert.equal(onScreen(), bView);
  assert.deepEqual(aView.getBounds(), { x: 0, y: 0, width: 1, height: 1 });

  // Simulate a stale show() that painted A's view over the new panel while A
  // was already a background presence.
  aView.setBounds(PANEL_BOUNDS);
  invoke("openwork:browser:setVisibleSession", "A", { browserVisible: false });
  await flush();

  assert.deepEqual(aView.getBounds(), { x: 0, y: 0, width: 1, height: 1 }, "the background presence is re-asserted");
  assert.equal(onScreen(), null);
});

test("closing a conversation's last tab tells only that conversation its panel is empty", async () => {
  const { invoke, onScreen, messages } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  invoke("openwork:browser:createTab", "https://a.example", "A");
  const aView = onScreen();
  const { tabId } = invoke("openwork:browser:createTab", "https://b.example", "B");
  await flush();

  invoke("openwork:browser:closeTab", tabId);

  assert.equal(onScreen(), aView, "A keeps browsing");
  assert.deepEqual(messages("openwork:browser:panel-closed"), [{ ownerSessionId: "B" }]);
  assert.deepEqual(invoke("openwork:browser:state").tabs.map((tab) => tab.ownerSessionId), ["A"]);
});

test("tabs created without a conversation stay shared and behave as before", async () => {
  const { invoke, onScreen, messages } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  invoke("openwork:browser:createTab", "https://shared.example");
  await flush();

  const state = invoke("openwork:browser:state");
  assert.equal(state.tabs[0].ownerSessionId, null);
  assert.ok(onScreen(), "a shared tab is on screen");

  invoke("openwork:browser:setVisibleSession", "A");
  assert.ok(onScreen(), "a shared tab stays on screen for every conversation");
  invoke("openwork:browser:closeAllTabs");
  assert.deepEqual(messages("openwork:browser:panel-closed"), [{ ownerSessionId: null }]);
});

test("agent navigation keeps local preview URLs usable instead of forcing https", async () => {
  const { invoke, children } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  invoke("openwork:browser:createTab", "https://example.com");
  await flush();

  for (const url of ["file:///tmp/index.html", "data:text/html,hi", "http://localhost:3000/page"]) {
    await invoke("openwork:browser:navigate", url);
    assert.equal(children[0].webContents.getURL(), url, `${url} must reach the view unchanged`);
  }

  await invoke("openwork:browser:navigate", "example.com");
  assert.equal(children[0].webContents.getURL(), "https://example.com");
});

const browserSession = electron.session.fromPartition("persist:openwork-browser");
const PF_CERT = {
  data: "-----BEGIN CERTIFICATE-----\nPF stable leaf\n-----END CERTIFICATE-----",
  issuerName: "PF ROOT CA",
  subjectName: "bad.example",
};

async function verifyCertificate(request) {
  let result;
  browserSession.verifyProc(request, (code) => { result = code; });
  await waitFor(() => result !== undefined);
  return result;
}

function authorityInvalid(hostname, certificate = PF_CERT) {
  return {
    hostname,
    verificationResult: "net::ERR_CERT_AUTHORITY_INVALID",
    errorCode: -202,
    certificate,
  };
}

test("temporarily trusts the approved certificate for every later call", async () => {
  const { invoke, onScreen } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  invoke("openwork:browser:createTab", "https://bad.example/hub/");
  const view = onScreen();
  await flush();
  view.webContents.emit("did-start-navigation", "https://bad.example/hub/", false, true);

  electron.dialog.nextResponse = 1;
  const dialogsBefore = electron.dialog.calls.length;
  const first = await verifyCertificate(authorityInvalid("bad.example"));
  assert.equal(first, 0);
  assert.equal(electron.dialog.calls.length, dialogsBefore + 1);

  const https = await verifyCertificate(authorityInvalid("bad.example"));
  assert.equal(https, 0, "later HTTPS calls reuse the approved certificate");
  assert.equal(electron.dialog.calls.length, dialogsBefore + 1, "no second dialog for the same certificate");

  const wss = await verifyCertificate(authorityInvalid("bad.example"));
  assert.equal(wss, 0, "WebSocket handshakes reuse the approved certificate");

  const sameCertOtherHost = await verifyCertificate(authorityInvalid("wss.bad.example"));
  assert.equal(sameCertOtherHost, 0, "the decision is keyed by the certificate, not the hostname");
  assert.equal(electron.dialog.calls.length, dialogsBefore + 1);
});

test("asks again when a redirect lands on a different certificate", async () => {
  const { invoke, onScreen } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  invoke("openwork:browser:createTab", "https://bi.example/hub/");
  const view = onScreen();
  await flush();
  view.webContents.emit("did-start-navigation", "https://bi.example/hub/", false, true);

  electron.dialog.nextResponse = 1;
  const biCertificate = { data: "bi-leaf", issuerName: "PF SUBORDINATE CA 01" };
  const first = await verifyCertificate(authorityInvalid("bi.example", biCertificate));
  assert.equal(first, 0);
  const dialogsAfterFirst = electron.dialog.calls.length;

  view.webContents.emit("will-redirect", "https://auth.example/login", false, true);
  const authCertificate = { data: "auth-wildcard-leaf", issuerName: "PF SUBORDINATE CA 01" };
  const second = await verifyCertificate(authorityInvalid("auth.example", authCertificate));
  assert.equal(second, 0, "a redirect to a different certificate asks again");
  assert.equal(electron.dialog.calls.length, dialogsAfterFirst + 1);

  const reused = await verifyCertificate(authorityInvalid("auth.example", authCertificate));
  assert.equal(reused, 0);
  assert.equal(electron.dialog.calls.length, dialogsAfterFirst + 1, "the redirect target is remembered too");
});

test("denies by default and remembers nothing until the user allows", async () => {
  const { invoke, onScreen } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  invoke("openwork:browser:createTab", "https://bad.example/");
  const view = onScreen();
  await flush();
  view.webContents.emit("did-start-navigation", "https://bad.example/", false, true);

  electron.dialog.nextResponse = 0;
  const dialogsBefore = electron.dialog.calls.length;
  const first = await verifyCertificate(authorityInvalid("bad.example"));
  assert.equal(first, -3);
  assert.equal(electron.dialog.calls.length, dialogsBefore + 1);

  view.webContents.emit("did-start-navigation", "https://bad.example/again", false, true);
  const second = await verifyCertificate(authorityInvalid("bad.example"));
  assert.equal(second, -3);
  assert.equal(electron.dialog.calls.length, dialogsBefore + 2, "a denial is not remembered across navigations");
});

test("passes unrelated certificate errors to Chromium without prompting", async () => {
  const { invoke, onScreen } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS);
  invoke("openwork:browser:createTab", "https://expired.example/");
  const view = onScreen();
  await flush();
  view.webContents.emit("did-start-navigation", "https://expired.example/", false, true);

  electron.dialog.nextResponse = 1;
  const dialogsBefore = electron.dialog.calls.length;
  const expired = await verifyCertificate({
    hostname: "expired.example",
    verificationResult: "net::ERR_CERT_DATE_INVALID",
    errorCode: -201,
    certificate: { data: "expired", issuerName: "Some CA" },
  });
  assert.equal(expired, -3);

  view.webContents.emit("did-start-navigation", "https://good.example/", false, true);
  const thirdParty = await verifyCertificate({
    hostname: "third.example",
    verificationResult: "net::ERR_CERT_AUTHORITY_INVALID",
    errorCode: -202,
    certificate: { data: "third-party", issuerName: "Other CA" },
  });
  assert.equal(thirdParty, -3, "subresources from other hosts never trigger the prompt");
  assert.equal(electron.dialog.calls.length, dialogsBefore, "no dialog for unrelated certificate errors");
});

/** @returns {any} */
function fakeDownloadItem(content, { name = "documento.pdf", mime = "application/pdf" } = {}) {
  const item = /** @type {any} */ (new EventEmitter());
  item.savedPath = null;
  item.setSavePath = (value) => { item.savedPath = value; };
  item.getFilename = () => name;
  item.getMimeType = () => mime;
  item.getReceivedBytes = () => Buffer.byteLength(content);
  return item;
}

async function withDownloadWorkspace(run) {
  const base = await mkdtemp(path.join(tmpdir(), "rocket-browser-downloads-"));
  const root = path.join(base, "workspace");
  await mkdir(root, { recursive: true });
  /** @type {any} */ (electron.app).paths.userData = path.join(base, "userData");
  try {
    await run(root);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

test("an agent tab download is captured in staging and saved into the workspace without a dialog", async () => {
  await withDownloadWorkspace(async (root) => {
    const { invoke, onScreen, panel } = createPanel(0, { getAuthorizedRoots: async () => [root] });
    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const opened = await invoke("openwork:browser:openUrl", "https://sei.example/documento", "builtin", { sessionId: "A" });
    const view = onScreen();
    assert.ok(view);

    const content = "conteudo do processo";
    const item = fakeDownloadItem(content);
    electron.session.fromPartition("persist:openwork-browser").emit("will-download", item, view.webContents);
    assert.ok(item.savedPath, "the download is given a path instead of the native dialog");
    assert.equal(path.dirname(item.savedPath), path.join(/** @type {any} */ (electron.app).paths.userData, "browser-downloads", opened.tabId));
    await writeFile(item.savedPath, content);
    item.emit("done", {}, "completed");

    const destination = path.join(root, "sei", "2026", "documento.pdf");
    const saved = await panel.browserTask({ sessionId: "A", operation: "download", args: { tabId: opened.tabId, destinationPath: destination } });

    assert.equal(saved.ok, true);
    assert.equal(saved.path, await realpath(destination));
    assert.equal(saved.bytes, Buffer.byteLength(content));
    assert.equal(saved.name, "documento.pdf");
    assert.equal(saved.mime, "application/pdf");
    assert.equal(await readFile(destination, "utf8"), content);

    const repeated = await panel.browserTask({ sessionId: "A", operation: "download", args: { tabId: opened.tabId, destinationPath: path.join(root, "again.pdf") } });
    assert.equal(repeated.ok, false);
    assert.equal(repeated.code, "download_missing");
  });
});

test("a tab the person opened keeps the ordinary download dialog", async () => {
  await withDownloadWorkspace(async (root) => {
    const { invoke, onScreen, panel } = createPanel(0, { getAuthorizedRoots: async () => [root] });
    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const created = invoke("openwork:browser:createTab", "https://www.google.com", "A");
    const view = onScreen();
    await flush();
    assert.equal(view.webContents.getURL(), "https://www.google.com");

    const item = fakeDownloadItem("manual");
    electron.session.fromPartition("persist:openwork-browser").emit("will-download", item, view.webContents);
    assert.equal(item.savedPath, null, "no capture path is set for a person's tab");

    const saved = await panel.browserTask({ sessionId: "A", operation: "download", args: { tabId: created.tabId, destinationPath: path.join(root, "manual.pdf") } });
    assert.equal(saved.ok, false);
    assert.equal(saved.code, "download_unavailable");
  });
});

test("a navigation that became a download is reported as download_started", async () => {
  await withDownloadWorkspace(async (root) => {
    const { invoke, onScreen, panel } = createPanel(0, { getAuthorizedRoots: async () => [root] });
    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const opened = await invoke("openwork:browser:openUrl", "https://sei.example/documento", "builtin", { sessionId: "A" });
    const view = onScreen();
    const item = fakeDownloadItem("pdf");
    view.webContents.loadURL = async () => {
      electron.session.fromPartition("persist:openwork-browser").emit("will-download", item, view.webContents);
      throw Object.assign(new Error("ERR_ABORTED"), { code: "ERR_ABORTED" });
    };

    const result = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: opened.tabId, url: "https://sei.example/arquivo/123" } });
    assert.equal(result.ok, true);
    assert.equal(result.outcome, "download_started");
    assert.match(result.next, /browser_download/);
  });
});

test("a captured download is never placed outside the authorized workspace", async () => {
  await withDownloadWorkspace(async (root) => {
    const { invoke, onScreen, panel } = createPanel(0, { getAuthorizedRoots: async () => [root] });
    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const opened = await invoke("openwork:browser:openUrl", "https://sei.example/documento", "builtin", { sessionId: "A" });
    const view = onScreen();
    const item = fakeDownloadItem("secret");
    electron.session.fromPartition("persist:openwork-browser").emit("will-download", item, view.webContents);
    await writeFile(item.savedPath, "secret");
    item.emit("done", {}, "completed");

    const result = await panel.browserTask({ sessionId: "A", operation: "download", args: { tabId: opened.tabId, destinationPath: path.join(root, "..", "escape.pdf") } });
    assert.equal(result.ok, false);
    assert.equal(result.code, "unauthorized_path");
  });
});

test("opening an address that is a file keeps the tab and reports download_started", async () => {
  await withDownloadWorkspace(async (root) => {
    const { invoke, panel } = createPanel(0, { getAuthorizedRoots: async () => [root] });
    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const item = fakeDownloadItem("pdf file");
    globalThis.__electronDownloadOnLoad = (webContents) => {
      electron.session.fromPartition("persist:openwork-browser").emit("will-download", item, webContents);
      return Promise.reject(Object.assign(new Error("ERR_ABORTED"), { code: "ERR_ABORTED" }));
    };
    try {
      const opened = await invoke("openwork:browser:openUrl", "https://sei.example/arquivo/123", "builtin", { sessionId: "A" });
      assert.equal(opened.ok, true);
      assert.equal(opened.outcome, "download_started");
      assert.equal(opened.download, "captured");
      assert.match(opened.next, /browser_download/);

      await writeFile(item.savedPath, "pdf file");
      item.emit("done", {}, "completed");
      const saved = await panel.browserTask({ sessionId: "A", operation: "download", args: { tabId: opened.tabId, destinationPath: path.join(root, "arquivo.pdf") } });
      assert.equal(saved.ok, true);
      assert.equal(await readFile(path.join(root, "arquivo.pdf"), "utf8"), "pdf file");
    } finally {
      delete globalThis.__electronDownloadOnLoad;
    }
  });
});

async function queueCapturedDownload(view, content = "pdf") {
  const item = fakeDownloadItem(content);
  electron.session.fromPartition("persist:openwork-browser").emit("will-download", item, view.webContents);
  await writeFile(item.savedPath, content);
  item.emit("done", {}, "completed");
  return item;
}

test("uses the session workspace when the desktop registry has no local workspace", async () => {
  await withDownloadWorkspace(async (root) => {
    const { invoke, onScreen, panel } = createPanel(0, { getAuthorizedRoots: async () => [] });
    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const opened = await invoke("openwork:browser:openUrl", "https://sei.example/documento", "builtin", { sessionId: "A" });
    const view = onScreen();
    await queueCapturedDownload(view, "conteudo");

    const destination = path.join(root, "projeto", "data", "documento.pdf");
    const saved = await panel.browserTask({
      sessionId: "A", operation: "download",
      args: { tabId: opened.tabId, destinationPath: destination },
      workspaceRoot: root,
    });

    assert.equal(saved.ok, true);
    assert.equal(saved.path, await realpath(destination));
    assert.equal(await readFile(destination, "utf8"), "conteudo");
  });
});

test("refuses a volume root or the home directory as the session workspace", async () => {
  await withDownloadWorkspace(async (root) => {
    const { invoke, onScreen, panel } = createPanel(0, { getAuthorizedRoots: async () => [] });
    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const opened = await invoke("openwork:browser:openUrl", "https://sei.example/documento", "builtin", { sessionId: "A" });
    const view = onScreen();

    await queueCapturedDownload(view);
    const volume = await panel.browserTask({
      sessionId: "A", operation: "download",
      args: { tabId: opened.tabId, destinationPath: path.join(root, "volume.pdf") },
      workspaceRoot: path.parse(root).root,
    });
    assert.equal(volume.ok, false);
    assert.equal(volume.code, "unauthorized_path");

    await queueCapturedDownload(view);
    const home = await panel.browserTask({
      sessionId: "A", operation: "download",
      args: { tabId: opened.tabId, destinationPath: path.join(root, "home.pdf") },
      workspaceRoot: os.homedir(),
    });
    assert.equal(home.ok, false);
    assert.equal(home.code, "unauthorized_path");
  });
});

test("an agent navigation adopts a tab the person opened, so its next download is captured", async () => {
  await withDownloadWorkspace(async (root) => {
    const { invoke, onScreen, panel } = createPanel(0, { getAuthorizedRoots: async () => [root] });
    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const created = invoke("openwork:browser:createTab", "https://www.google.com", "A");
    const view = onScreen();
    await flush();

    const manual = fakeDownloadItem("manual");
    electron.session.fromPartition("persist:openwork-browser").emit("will-download", manual, view.webContents);
    assert.equal(manual.savedPath, null, "a download on an untouched person's tab keeps the native dialog");

    const navigation = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: created.tabId, url: "https://sei.example/documento" } });
    assert.equal(navigation.ok, true);

    const item = fakeDownloadItem("captured");
    electron.session.fromPartition("persist:openwork-browser").emit("will-download", item, view.webContents);
    assert.ok(item.savedPath, "after the agent drives the tab, the download is captured");
    await writeFile(item.savedPath, "captured");
    item.emit("done", {}, "completed");

    const saved = await panel.browserTask({ sessionId: "A", operation: "download", args: { tabId: created.tabId, destinationPath: path.join(root, "adotado.pdf") } });
    assert.equal(saved.ok, true);
    assert.equal(await readFile(path.join(root, "adotado.pdf"), "utf8"), "captured");
  });
});

test("browser_open reuses the conversation's tab on the same site instead of creating another", async () => {
  const { invoke, panel } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  const first = await panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://sei.example/pagina-um" } });
  assert.equal(first.ok, true);

  const second = await panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://sei.example/pagina-dois" } });
  assert.equal(second.ok, true);
  assert.equal(second.tabId, first.tabId);
  assert.equal(second.outcome, "navigation_finished");
  assert.equal(invoke("openwork:browser:state").tabs.length, 1);
  assert.equal(invoke("openwork:browser:state").tabs[0].url, "https://sei.example/pagina-dois");

  const otherSite = await panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://outro.example/" } });
  assert.equal(otherSite.ok, true);
  assert.notEqual(otherSite.tabId, first.tabId);

  const explicitTab = await panel.browserTask({ sessionId: "A", operation: "open", args: { tabId: otherSite.tabId, url: "https://outro.example/dois" } });
  assert.equal(explicitTab.ok, true);
  assert.equal(explicitTab.tabId, otherSite.tabId);

  const forced = await panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://sei.example/pagina-tres", newTab: true } });
  assert.equal(forced.ok, true);
  assert.notEqual(forced.tabId, first.tabId);
  assert.equal(invoke("openwork:browser:state").tabs.length, 3);
});

test("blocked main-window navigation reuses a tab on the same site", async () => {
  const { invoke, panel } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  await panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://sei.example/um" } });

  panel.routeBlockedMainWindowNavigation("https://sei.example/dois");
  await waitFor(() => invoke("openwork:browser:state").tabs[0]?.url === "https://sei.example/dois");
  assert.equal(invoke("openwork:browser:state").tabs.length, 1);

  panel.routeBlockedMainWindowNavigation("https://outro.example/");
  await waitFor(() => invoke("openwork:browser:state").tabs.length === 2);
});

test("agent tabs block mutating SEI navigations while the person's tab keeps working", async () => {
  const { invoke, onScreen, panel } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  const opened = await invoke("openwork:browser:openUrl", "https://sei5.example.test/sei/controlador.php?acao=procedimento_trabalhar", "builtin", { sessionId: "A" });
  const blockedUrl = "https://sei5.example.test/sei/controlador.php?acao=documento_alterar_recebido&id_documento=1";

  const navigation = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: opened.tabId, url: blockedUrl } });
  assert.equal(navigation.ok, false);
  assert.equal(navigation.code, "protected_action");
  const open = await panel.browserTask({ sessionId: "A", operation: "open", args: { url: blockedUrl, newTab: true } });
  assert.equal(open.ok, false);
  assert.equal(open.code, "protected_action");

  const view = onScreen();
  let prevented = false;
  view.webContents.emit("will-frame-navigate", { url: blockedUrl, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);

  const allowed = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: opened.tabId, url: "https://sei5.example.test/sei/controlador.php?acao=arvore_visualizar&id_documento=2" } });
  assert.equal(allowed.ok, true);

  invoke("openwork:browser:createTab", "https://sei5.example.test/sei/controlador.php?acao=procedimento_trabalhar", "A");
  await flush();
  const userView = onScreen();
  let preventedForPerson = false;
  userView.webContents.emit("will-frame-navigate", { url: blockedUrl, preventDefault() { preventedForPerson = true; } });
  assert.equal(preventedForPerson, false, "a tab the person opened keeps normal navigation");
});

test("browser guard config applies per domain and can be overridden", async () => {
  const guardConfig = {
    version: 1,
    sites: [{
      id: "teste",
      domains: ["guard.example"],
      navigation: { path: "/bloqueado", actionParam: "op", blockedActionPatterns: ["apagar*"], offLimitsPatterns: [] },
      labels: { blockedTerms: ["apagar"] },
      hints: [],
    }],
  };
  const { invoke, onScreen, panel } = createPanel(0, { guardConfig });
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  const opened = await invoke("openwork:browser:openUrl", "https://guard.example/inicio", "builtin", { sessionId: "A" });

  const blocked = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: opened.tabId, url: "https://guard.example/bloqueado?op=apagarTudo" } });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "protected_action");

  const view = onScreen();
  let prevented = false;
  view.webContents.emit("will-frame-navigate", { url: "https://guard.example/bloqueado?op=apagarTudo", preventDefault() { prevented = true; } });
  assert.equal(prevented, true);

  const other = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: opened.tabId, url: "https://outro.example/bloqueado?op=apagarTudo" } });
  assert.equal(other.ok, true, "other domains are not affected by the rule");
});

test("browser guard IPC reads, saves and resets the config and updates live guards", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "rocket-browser-guards-ipc-"));
  const guardConfigPath = path.join(base, "browser-guards.json");
  try {
    const { invoke, panel } = createPanel(0, { guardConfigPath });
    const initial = await invoke("openwork:browserGuards:get");
    assert.equal(initial.path, guardConfigPath);
    assert.equal(initial.config.sites[0].id, "sei");

    const custom = {
      version: 1,
      sites: [{
        id: "x",
        domains: ["x.test"],
        navigation: { path: "/x", actionParam: "op", blockedActionPatterns: ["go*"], offLimitsPatterns: [] },
        labels: { blockedTerms: ["apagar"] },
        hints: [],
      }],
    };
    const saved = await invoke("openwork:browserGuards:save", custom);
    assert.equal(saved.config.sites.length, 1);
    assert.equal(saved.config.sites[0].id, "x");
    assert.equal(JSON.parse(await readFile(guardConfigPath, "utf8")).sites[0].id, "x");

    invoke("openwork:browser:show", PANEL_BOUNDS, "A");
    const opened = await invoke("openwork:browser:openUrl", "https://start.example/", "builtin", { sessionId: "A" });
    const blockedCustom = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: opened.tabId, url: "https://x.test/x?op=going" } });
    assert.equal(blockedCustom.ok, false);
    assert.equal(blockedCustom.code, "protected_action");
    const formerlySei = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: opened.tabId, url: "https://sei5.example.test/sei/controlador.php?acao=documento_excluir" } });
    assert.equal(formerlySei.ok, true, "saving a custom config replaced the default SEI rules");

    await assert.rejects(invoke("openwork:browserGuards:save", { version: 1, sites: [{}] }), /id|domains|navigation/);
    assert.equal(JSON.parse(await readFile(guardConfigPath, "utf8")).sites[0].id, "x", "invalid save leaves the file untouched");

    const reset = await invoke("openwork:browserGuards:reset");
    assert.equal(reset.config.sites[0].id, "sei");
    await assert.rejects(readFile(guardConfigPath), { code: "ENOENT" });
    const blockedSei = await panel.browserTask({ sessionId: "A", operation: "navigate", args: { tabId: opened.tabId, url: "https://sei5.example.test/sei/controlador.php?acao=documento_excluir" } });
    assert.equal(blockedSei.ok, false);
    assert.equal(blockedSei.code, "protected_action");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("a tab opened by a page stays in the conversation's built-in browser", async () => {
  const { invoke, onScreen, panel } = createPanel();
  electron.shell.opened.length = 0;
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  const parent = await panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://curso.example/" } });
  const answer = onScreen().webContents.windowOpenHandler({ url: "https://curso.example/modulo", disposition: "foreground-tab" });
  assert.equal(answer.action, "allow");
  answer.createWindow({ webContents: {} });
  await flush();

  const { tabs } = invoke("openwork:browser:state");
  assert.equal(tabs.length, 2);
  assert.ok(tabs.every((tab) => tab.ownerSessionId === "A"));
  const listed = await panel.browserTask({ sessionId: "A", operation: "tabs", args: {} });
  assert.equal(listed.tabs.length, 2);
  assert.equal(listed.tabs.find((tab) => tab.visible).tabId !== parent.tabId, true);
  assert.deepEqual(electron.shell.opened, []);
});

test("page links to other applications follow the conversation's browser scope", async () => {
  const { invoke, onScreen, panel, messages } = createPanel();
  electron.shell.opened.length = 0;
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  await panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://curso.example/" } });
  const open = (url) => onScreen().webContents.windowOpenHandler({ url, disposition: "foreground-tab" }).action;

  assert.equal(invoke("openwork:browser:getScope", "A"), "builtin");
  assert.equal(open("mailto:tutor@example.test"), "deny");
  await flush();
  assert.deepEqual(electron.shell.opened, []);

  assert.equal(invoke("openwork:browser:setScope", "A", "external"), "external");
  assert.deepEqual(messages("openwork:browser:scope-changed"), [{ sessionId: "A", scope: "external" }]);
  assert.equal(panel.browserScope("A"), "external");
  assert.equal(panel.browserScope("B"), "builtin");
  assert.equal(open("mailto:tutor@example.test"), "deny");
  await flush();
  assert.deepEqual(electron.shell.opened, ["mailto:tutor@example.test"]);
});

test("a page cannot fill the panel with tabs", async () => {
  const { invoke, onScreen, panel } = createPanel();
  invoke("openwork:browser:show", PANEL_BOUNDS, "A");
  await panel.browserTask({ sessionId: "A", operation: "open", args: { url: "https://curso.example/" } });
  const contents = onScreen().webContents;
  let opened = 0;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const answer = contents.windowOpenHandler({ url: "https://curso.example/x", disposition: "background-tab" });
    if (answer.action !== "allow") break;
    answer.createWindow({ webContents: {} });
    opened += 1;
  }
  assert.equal(opened, 19);
});

test("the browser scope is remembered and defaults to the built-in browser", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "rocket-browser-scope-"));
  const scopePath = path.join(dir, "browser-scope.json");
  try {
    createPanel(0, { scopePath }).invoke("openwork:browser:setScope", "A", "external");
    const reopened = createPanel(0, { scopePath });
    assert.equal(reopened.panel.browserScope("A"), "external");
    reopened.invoke("openwork:browser:setScope", "A", "builtin");
    assert.equal(createPanel(0, { scopePath }).panel.browserScope("A"), "builtin");
    assert.throws(() => reopened.invoke("openwork:browser:setScope", "A", "qualquer"));
    assert.throws(() => reopened.invoke("openwork:browser:setScope", "", "external"));
    await writeFile(scopePath, "{");
    const warn = console.warn; console.warn = () => {};
    try { assert.equal(createPanel(0, { scopePath }).panel.browserScope("A"), "builtin"); } finally { console.warn = warn; }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
