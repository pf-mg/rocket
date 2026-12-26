// Native integration test: tabs and windows a page opens stay in the built-in
// browser, keep the page's session and opener, and are reported to the agent.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { app, BrowserWindow, shell } from "electron";
import { createBrowserPanel } from "../electron/browser-panel.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await check()) return;
    await wait(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function main() {
  await app.whenReady();
  const external = [];
  shell.openExternal = async (url) => { external.push(url); };
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const signedIn = (request.headers.cookie ?? "").includes("session=ok");
    const html = (body) => { response.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "session=ok" }); response.end(`<!doctype html><title>${url.pathname}</title>${body}`); };
    if (url.pathname === "/curso") {
      return html(`<h1>Curso</h1>
        <a href="/modulo" target="_blank">Abrir módulo</a>
        <button onclick="const w = window.open('about:blank'); w.document.write('<h1>Escrita pela página</h1>')">Janela vazia</button>
        <button onclick="window.open('/filha')">Janela filha</button>
        <form action="/envio" method="post" target="_blank"><input type="hidden" name="campo" value="valor"><button>Enviar</button></form>
        <a href="mailto:tutor@example.test" target="_blank">Escrever ao tutor</a>
        <p id="aviso"></p>`);
    }
    if (url.pathname === "/modulo") return html(`<h1>Módulo ${signedIn ? "com login" : "sem login"}</h1>`);
    if (url.pathname === "/filha") return html(`<h1>Filha</h1><button onclick="opener.document.getElementById('aviso').textContent='Filha avisou'; window.close()">Concluir</button>`);
    if (url.pathname === "/envio") {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => html(`<h1>${request.method} ${body}</h1>`));
      return undefined;
    }
    response.writeHead(404); response.end(); return undefined;
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const win = new BrowserWindow({ show: true, width: 1100, height: 900 });
  const handlers = new Map();
  const panel = createBrowserPanel({ getWindow: () => win, remoteDebugPort: 0, onDeepLink: () => {} });
  panel.registerIpc({ handle: (name, fn) => handlers.set(name, fn), on: () => {} });
  const invoke = (name, ...args) => handlers.get(name)(null, ...args);
  invoke("openwork:browser:show", { x: 0, y: 0, width: 1000, height: 800 }, "A");
  const windowsBefore = BrowserWindow.getAllWindows().length;

  /** Runs every check in one conversation; B is never on screen. */
  async function exercise(sessionId) {
    const task = (operation, args = {}) => panel.browserTask({ sessionId, operation, args });
    const text = async (tabId) => (await task("observe", { mode: "full", query: {}, includeText: true, tabId })).text ?? "";
    const opened = await task("open", { url: `${base}/curso` });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    // Chromium drops input that arrives before a page's first paint.
    await wait(800);
    const click = async (name) => {
      const seen = await task("observe", { mode: "interactive", query: {}, tabId: opened.tabId });
      const control = seen.elements.find((element) => element.name === name);
      assert.ok(control, `${name} is observed`);
      return task("act", { tabId: opened.tabId, observationId: seen.observationId, actions: [{ type: "click", ref: control.ref }] });
    };

    const module = await click("Abrir módulo");
    assert.equal(module.openedTabs?.length, 1, JSON.stringify(module));
    const moduleTab = module.openedTabs[0].tabId;
    await waitFor(async () => /Módulo/.test(await text(moduleTab)), "the module tab");
    assert.match(await text(moduleTab), /Módulo com login/);
    const image = await task("observe", { mode: "interactive", includeImage: true, tabId: moduleTab });
    assert.equal(image.ok, true, JSON.stringify(image));
    assert.ok(image.image?.data?.length > 100, "the new tab renders");

    const blank = await click("Janela vazia");
    assert.equal(blank.openedTabs?.length, 1, JSON.stringify(blank));

    const posted = await click("Enviar");
    assert.equal(posted.openedTabs?.length, 1, JSON.stringify(posted));
    await waitFor(async () => /POST campo=valor/.test(await text(posted.openedTabs[0].tabId)), "the form post");

    const child = await click("Janela filha");
    const childTab = child.openedTabs[0].tabId;
    await waitFor(async () => /Filha/.test(await text(childTab)), "the child tab");
    const seen = await task("observe", { mode: "interactive", query: {}, tabId: childTab });
    await task("act", { tabId: childTab, observationId: seen.observationId, actions: [{ type: "click", ref: seen.elements.find((element) => element.name === "Concluir").ref }] });
    await waitFor(async () => !(await task("tabs")).tabs.some((tab) => tab.tabId === childTab), "the child tab to close itself");
    assert.match(await text(opened.tabId), /Filha avisou/);

    const mail = await click("Escrever ao tutor");
    assert.equal(mail.code, "external_app_blocked", JSON.stringify(mail));
    assert.equal((await task("tabs")).tabs.length, 4);
    // Closing the parent leaves the tabs it opened alone.
    invoke("openwork:browser:closeTab", opened.tabId);
    await wait(200);
    assert.equal((await task("tabs")).tabs.length, 3);
    assert.match(await text(moduleTab), /Módulo com login/);
  }

  try {
    await exercise("A");
    await exercise("B");
    assert.deepEqual(external, [], "nothing reached the system browser");
    assert.equal(BrowserWindow.getAllWindows().length, windowsBefore, "no extra window was created");
    console.log("Page-opened tabs, session, opener, form post and self-closing passed.");
  } finally {
    panel.destroy();
    win.destroy();
    server.close();
    app.quit();
  }
}
void main().catch((error) => { console.error(error); app.exit(1); });
