// Native integration test: opens a temporary Electron window and loopback page.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { app, BrowserWindow } from "electron";
import { createBrowserPanel } from "../electron/browser-panel.mjs";

async function main() {
  await app.whenReady();
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<h1>Portal teste</h1><label for="name">Nome</label><input id="name"><button onclick="document.querySelector('#result').textContent='Concluido'">Enviar</button><p id="result">Pendente</p>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  const win = new BrowserWindow({ show: true, width: 1000, height: 800 });
  const handlers = new Map();
  const panel = createBrowserPanel({ getWindow: () => win, remoteDebugPort: 0, onDeepLink: () => {} });
  panel.registerIpc({ handle: (name, fn) => handlers.set(name, fn), on: () => {} });
  handlers.get("openwork:browser:show")(null, { x: 0, y: 0, width: 800, height: 700 }, "A");
  const task = (sessionId, operation, args = {}) => panel.browserTask({ sessionId, operation, args });
  try {
    for (const sessionId of ["A", "B"]) {
      const opened = await task(sessionId, "open", { url: `http://127.0.0.1:${address.port}/` });
      assert.equal(opened.ok, true);
      assert.equal(opened.visible, sessionId === "A");
      const observed = await task(sessionId, "observe", { mode: "interactive" });
      assert.equal(observed.ok, true);
      const button = observed.elements?.find((element) => element.name === "Enviar");
      assert.ok(button);
      if (sessionId === "A") await new Promise((resolve) => setTimeout(resolve, 500));
      const acted = await task(sessionId, "act", { observationId: observed.observationId, actions: [{ type: "click", ref: button.ref }] });
      assert.equal(acted.ok, true);
      const result = await task(sessionId, "observe", { mode: "full", includeText: true });
      assert.match(result.text, /Concluido/);
    }
    const forbidden = await task("B", "observe", { tabId: (await task("A", "tabs")).tabs[0].tabId });
    assert.equal(forbidden.code, "wrong_conversation");
    const foreground = win.contentView.children.find((view) => view.getBounds().width > 1);
    assert.ok(foreground);
    const contents = foreground.webContents;
    const crashed = once(contents, "render-process-gone", { signal: AbortSignal.timeout(10_000) });
    contents.forcefullyCrashRenderer();
    await crashed;
    handlers.get("openwork:browser:setVisibleSession")(null, "B");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(win.isDestroyed(), false);
    handlers.get("openwork:browser:setVisibleSession")(null, "A");
    const ready = once(contents, "dom-ready", { signal: AbortSignal.timeout(10_000) });
    contents.reload();
    await ready;
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(contents.isCrashed(), false);
    assert.equal(win.isDestroyed(), false);
    console.log("Browser automation and renderer crash recovery passed with CDP port closed.");
  } finally {
    panel.destroy();
    win.destroy();
    server.close();
    app.quit();
  }
}
void main().catch((error) => { console.error(error); app.exit(1); });
