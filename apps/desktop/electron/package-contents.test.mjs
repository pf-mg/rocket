import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import asar from "@electron/asar";
import { assertWithinBudget, loadInstallerLimit } from "../scripts/size-budget.mjs";

// Requisitos 10.2 e 10.3.
const desktop = fileURLToPath(new URL("../", import.meta.url));
const forbidden = /(?:^|[\\/])node_modules[\\/](?:[^\\/]*microsandbox[^\\/]*|@superradcompany|@microsandbox|@sentry|onnxruntime-web)(?:[\\/]|$)/i;

export function forbiddenEntries(entries) {
  return entries.filter(entry => forbidden.test(entry));
}

function walk(dir) {
  const found = [];
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    found.push(full);
    if (item.isDirectory()) found.push(...walk(full));
  }
  return found;
}

// ROCKET_PACKAGE_RESOURCES aponta para a pasta `resources` do pacote gerado.
function resourcesDir() {
  const candidates = [
    process.env.ROCKET_PACKAGE_RESOURCES,
    path.join(desktop, "dist-rocket-win", "win-unpacked", "resources"),
    path.join(desktop, "dist-rocket-mac", "mac-arm64", "Rocket.app", "Contents", "Resources"),
  ].filter(Boolean);
  return candidates.find(dir => existsSync(path.join(dir, "app.asar")));
}

test("o detector de entradas proibidas reconhece os pacotes removidos", () => {
  const entries = [
    "\\node_modules\\@microsandbox\\types",
    "/node_modules/microsandbox-win32-x64/bin",
    "/node_modules/@superradcompany/x/index.js",
    "/node_modules/@sentry/node/index.js",
    "/node_modules/onnxruntime-web/dist/ort.js",
  ];
  assert.deepEqual(forbiddenEntries(entries), entries);
  assert.deepEqual(forbiddenEntries(["/node_modules/onnxruntime-node/x", "/electron/sentry-notes.txt"]), []);
});

test("o limite de tamanho informa o tamanho e o limite", () => {
  assert.ok(loadInstallerLimit("win") > 0);
  assert.ok(loadInstallerLimit("mac") > 0);
  assert.doesNotThrow(() => assertWithinBudget("a.exe", 10, 10));
  assert.throws(() => assertWithinBudget("a.exe", 11, 10), /11 bytes.*limite de 10 bytes/);
});

test("o pacote gerado não contém microsandbox, @superradcompany, @sentry nem onnxruntime-web", t => {
  const resources = resourcesDir();
  if (!resources) {
    t.skip("Nenhum pacote gerado; rode package:rocket:win ou defina ROCKET_PACKAGE_RESOURCES.");
    console.warn("AVISO: teste do pacote ignorado, não há pacote gerado.");
    return;
  }
  const found = [
    ...asar.listPackage(path.join(resources, "app.asar")),
    ...(existsSync(path.join(resources, "app.asar.unpacked")) ? walk(path.join(resources, "app.asar.unpacked")) : []),
  ];
  assert.deepEqual(forbiddenEntries(found).slice(0, 10), []);
});

test("o pacote sem os módulos removidos passa na verificação", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rocket-pkg-"));
  try {
    writeFileSync(path.join(dir, "x.txt"), "x");
    assert.deepEqual(forbiddenEntries(walk(dir)), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
