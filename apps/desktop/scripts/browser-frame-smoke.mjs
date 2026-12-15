// Native integration test: same-origin iframes are observable and actionable
// by ref, and protected SEI navigations/controls are refused for agent tabs.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { app, BrowserWindow } from "electron";
import { createBrowserPanel } from "../electron/browser-panel.mjs";
import { DEFAULT_BROWSER_GUARD_CONFIG } from "../electron/browser-guards.mjs";

function minimalPdf() {
  const stream = "BT /F1 12 Tf 10 50 Td (PDF teste) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return pdf;
}

async function main() {
  await app.whenReady();
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/doc.pdf") {
      response.writeHead(200, { "content-type": "application/pdf", "content-disposition": "inline; filename=doc.pdf" });
      response.end(minimalPdf());
      return;
    }
    if (url.pathname !== "/sei/controlador.php") {
      response.writeHead(404); response.end(); return;
    }
    const acao = url.searchParams.get("acao") || "";
    const unshared = url.searchParams.get("unshared") === "1";
    const pdf = url.searchParams.get("pdf") === "1";
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (acao === "procedimento_trabalhar" && pdf) {
      response.end(`<!doctype html><html><head><title>SEI - 00000.000000/2026-00</title></head><body><h1>SEI simulado</h1>
        <iframe id="ifrPdf" src="/doc.pdf" style="width:800px;height:600px"></iframe>
      </body></html>`);
      return;
    }
    if (acao === "procedimento_trabalhar") {
      response.end(`<!doctype html><html><head><title>SEI - 00000.000001/2026-00</title></head><body><h1>SEI simulado</h1>
        <iframe id="ifrConteudoVisualizacao" src="/sei/controlador.php?acao=arvore_visualizar&frame=1&unshared=${unshared ? "1" : "0"}" style="width:800px;height:600px"></iframe>
      </body></html>`);
      return;
    }
    if (acao === "arvore_visualizar" && unshared) {
      response.end(`<!doctype html><html><head><title>SEI - Árvore Montar</title></head><body>
        <a id="not-shared" class="infraArvoreNo" href="about:blank" target="ifrConteudoVisualizacao"><span style="color: rgb(204, 158, 128);">Portaria 0000-EXEMPLO (00000000)</span></a>
      </body></html>`);
      return;
    }
    if (acao === "arvore_visualizar") {
      response.end(`<!doctype html><html><head><title>SEI - Árvore Montar</title></head><body>
        <div id="tree">Dentro do frame</div>
        <a id="bad" href="/sei/controlador.php?acao=documento_alterar_recebido&id_documento=1"><img title="Consultar/Alterar Documento Externo" alt="Consultar/Alterar Documento Externo" width="20" height="20"></a>
        <a id="jsbad" href="#" onclick="window.location.href='/sei/controlador.php?acao=documento_tramitar';return false;">Acao JS</a>
        <button id="safe" onclick="document.getElementById('tree').textContent='Acao segura feita'">Acao Segura</button>
        <button id="salvar" title="Salvar" onclick="document.getElementById('tree').textContent='NAO DEVERIA'">Salvar</button>
        <label for="campo">Campo</label><input id="campo">
        <button id="eco" onclick="document.getElementById('tree').textContent='Eco:'+document.getElementById('campo').value">Eco</button>
      </body></html>`);
      return;
    }
    response.end(`<h1>OUTRA PAGINA ${acao}</h1>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/sei/controlador.php`;
  const workspaceRoot = await mkdtemp(path.join(tmpdir(), "rocket-frame-smoke-"));
  const win = new BrowserWindow({ show: true, width: 1100, height: 900 });
  const handlers = new Map();
  // The SEI profile points at configured hosts by default; this loopback server plays
  // SEI, so the test replaces the profile's domains while keeping its rules.
  const guardConfig = {
    version: 1,
    sites: DEFAULT_BROWSER_GUARD_CONFIG.sites.map((site) => ({ ...site, domains: ["127.0.0.1"] })),
  };
  const panel = createBrowserPanel({
    getWindow: () => win,
    remoteDebugPort: 0,
    onDeepLink: () => {},
    guardConfig,
    getAuthorizedRoots: async () => [workspaceRoot],
  });
  panel.registerIpc({ handle: (name, fn) => handlers.set(name, fn), on: () => {} });
  handlers.get("openwork:browser:show")(null, { x: 0, y: 0, width: 1000, height: 800 }, "A");
  const task = (operation, args = {}) => panel.browserTask({ sessionId: "A", operation, args });
  try {
    const opened = await task("open", { url: `${base}?acao=procedimento_trabalhar` });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    await new Promise((resolve) => setTimeout(resolve, 800));

    const full = await task("observe", { mode: "full", includeText: true, tabId: opened.tabId });
    assert.equal(full.ok, true, JSON.stringify(full));
    assert.match(full.text, /Dentro do frame/);
    assert.ok(full.elements.some((element) => element.name === "Acao Segura"), "iframe button is observed");
    assert.ok(full.elements.some((element) => /Consultar\/Alterar/.test(element.name)), "iframe link is named by its image");
    assert.ok(full.elements.some((element) => element.name === "Salvar" && element.frame), "iframe elements carry their frame");

    const interactive = await task("observe", { mode: "interactive", query: {}, tabId: opened.tabId });
    const safe = interactive.elements.find((element) => element.name === "Acao Segura");
    const dangerous = interactive.elements.find((element) => element.name === "Consultar/Alterar Documento Externo");
    assert.ok(safe && dangerous);
    const clicked = await task("act", { tabId: opened.tabId, observationId: interactive.observationId, actions: [{ type: "click", ref: safe.ref }] });
    assert.equal(clicked.ok, true, JSON.stringify(clicked));
    assert.match((await task("observe", { mode: "full", query: {}, includeText: true, tabId: opened.tabId })).text, /Acao segura feita/);

    const blockedLink = await task("act", { tabId: opened.tabId, observationId: interactive.observationId, actions: [{ type: "click", ref: dangerous.ref }] });
    assert.equal(blockedLink.ok, false, JSON.stringify(blockedLink));
    assert.equal(blockedLink.code, "protected_action");

    const withImage = await task("observe", { mode: "full", query: {}, includeImage: true, tabId: opened.tabId });
    const save = withImage.elements.find((element) => element.name === "Salvar");
    const blockedCoordinates = await task("act", { tabId: opened.tabId, observationId: withImage.observationId,
      actions: [{ type: "click", x: Math.round(save.bounds.x + save.bounds.width / 2), y: Math.round(save.bounds.y + save.bounds.height / 2) }] });
    assert.equal(blockedCoordinates.ok, false, JSON.stringify(blockedCoordinates));
    assert.equal(blockedCoordinates.code, "protected_action");

    const formObs = await task("observe", { mode: "interactive", query: {}, tabId: opened.tabId });
    const field = formObs.elements.find((element) => element.name === "Campo");
    const filled = await task("act", { tabId: opened.tabId, observationId: formObs.observationId, actions: [{ type: "fill", ref: field.ref, text: "abc123" }] });
    assert.equal(filled.ok, true, JSON.stringify(filled));
    const ecoObs = await task("observe", { mode: "interactive", query: {}, tabId: opened.tabId });
    const eco = ecoObs.elements.find((element) => element.name === "Eco");
    const clickedEco = await task("act", { tabId: opened.tabId, observationId: ecoObs.observationId, actions: [{ type: "click", ref: eco.ref }] });
    assert.equal(clickedEco.ok, true, JSON.stringify(clickedEco));
    assert.match((await task("observe", { mode: "full", query: {}, includeText: true, tabId: opened.tabId })).text, /Eco:abc123/);

    const jsBad = ecoObs.elements.find((element) => element.name === "Acao JS");
    const blockedSubframe = await task("act", { tabId: opened.tabId, observationId: ecoObs.observationId, actions: [{ type: "click", ref: jsBad.ref }] });
    assert.equal(blockedSubframe.ok, false, JSON.stringify(blockedSubframe));
    assert.equal(blockedSubframe.code, "protected_action");

    const blockedNavigate = await task("navigate", { tabId: opened.tabId, url: `${base}?acao=documento_alterar` });
    assert.equal(blockedNavigate.ok, false);
    assert.equal(blockedNavigate.code, "protected_action");
    const blockedSettings = await task("navigate", { tabId: opened.tabId, url: `${base}?acao=usuario_configurar` });
    assert.equal(blockedSettings.ok, false);
    assert.equal(blockedSettings.code, "protected_action");

    const toUnshared = await task("navigate", { tabId: opened.tabId, url: `${base}?acao=procedimento_trabalhar&unshared=1` });
    assert.equal(toUnshared.ok, true, JSON.stringify(toUnshared));
    const hinted = await task("observe", { mode: "interactive", query: {}, tabId: opened.tabId });
    assert.equal(hinted.ok, true, JSON.stringify(hinted));
    assert.equal(hinted.hints?.[0]?.code, "sei_process_not_shared");
    assert.match(hinted.notice, /PROCESSO_NAO_COMPARTILHADO/);

    const toPdf = await task("navigate", { tabId: opened.tabId, url: `${base}?acao=procedimento_trabalhar&pdf=1` });
    assert.equal(toPdf.ok, true, JSON.stringify(toPdf));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const pdfObs = await task("observe", { mode: "interactive", query: {}, includeImage: true, tabId: opened.tabId });
    assert.equal(pdfObs.ok, true, JSON.stringify(pdfObs));
    const pdfHint = (pdfObs.hints || []).find((hint) => hint.code === "embedded_pdf_viewer");
    assert.ok(pdfHint, "embedded PDF viewer hint is reported");
    assert.ok(Number.isFinite(pdfHint.download?.x) && Number.isFinite(pdfHint.download?.y));
    const pdfClick = await task("act", {
      tabId: opened.tabId,
      observationId: pdfObs.observationId,
      actions: [{ type: "click", x: pdfHint.download.x, y: pdfHint.download.y }],
    });
    assert.equal(pdfClick.ok, true, JSON.stringify(pdfClick));
    assert.equal(pdfClick.download, "captured");
    const pdfDestination = path.join(workspaceRoot, "visualizador.pdf");
    const savedPdf = await panel.browserTask({
      sessionId: "A",
      operation: "download",
      args: { tabId: opened.tabId, destinationPath: pdfDestination },
      workspaceRoot,
    });
    assert.equal(savedPdf.ok, true, JSON.stringify(savedPdf));
    assert.equal((await readFile(pdfDestination)).subarray(0, 5).toString(), "%PDF-");
    console.log("Iframe observation/action, protected SEI guards and embedded PDF download passed.");
  } finally {
    panel.destroy();
    win.destroy();
    server.close();
    await rm(workspaceRoot, { recursive: true, force: true }).catch(() => undefined);
    app.quit();
  }
}
void main().catch((error) => { console.error(error); app.exit(1); });
