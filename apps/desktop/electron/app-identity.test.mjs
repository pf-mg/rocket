import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PUBLIC_DESKTOP_DISTRIBUTION } from "./desktop-distribution.mjs";
import { resolveAppIdentifier, resolveUserDataPath } from "./dev-profile.mjs";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(dirname, "..");
const localesDir = path.resolve(desktopRoot, "..", "app", "src", "i18n", "locales");

const APP_IDENTIFIER = "com.github.pf-mg.rocket";
const OPENWORK_WORD = /(?<![-A-Za-z0-9_])OpenWork(?![A-Za-z0-9_])/;
// Atribuição de origem: o texto cita o OpenWork de propósito.
const LOCALE_ATTRIBUTION_KEYS = [/^brand_origin\./, /^about\./, /^pleiades\.external_policy_note$/];
// Arquivos do processo principal cujo texto cita o OpenWork de propósito.
const ELECTRON_ATTRIBUTION_FILES = new Set(["about-panel.mjs"]);

test("a distribuição usa o identificador e o protocolo do Rocket", () => {
  assert.equal(PUBLIC_DESKTOP_DISTRIBUTION.appIdentifier, APP_IDENTIFIER);
  assert.equal(PUBLIC_DESKTOP_DISTRIBUTION.protocolScheme, "rocket");
});

test("o perfil de desenvolvimento fica em <appData>/<appIdentifier>.dev", () => {
  const appDataPath = path.join("tmp", "appData");
  const devAppIdentifier = `${PUBLIC_DESKTOP_DISTRIBUTION.appIdentifier}.dev`;
  const appIdentifier = resolveAppIdentifier({
    appRootPath: path.join("tmp", "rocket"),
    baseAppIdentifier: devAppIdentifier,
    devAppIdentifier,
    devProfile: "",
    isDevMode: true,
    isPackaged: false,
  });
  assert.equal(appIdentifier, `${APP_IDENTIFIER}.dev`);
  assert.equal(
    resolveUserDataPath({ appDataPath, appIdentifier }),
    path.join(appDataPath, `${APP_IDENTIFIER}.dev`),
  );
});

test("o processo principal registra só o protocolo do Rocket", async () => {
  const main = await readFile(path.join(dirname, "main.mjs"), "utf8");
  assert.match(main, /setAsDefaultProtocolClient\(DESKTOP_PROTOCOL_SCHEME\)/);
  assert.doesNotMatch(main, /openwork(-dev)?:\/\//);
  assert.doesNotMatch(main, /setAsDefaultProtocolClient\(["'`]/);
});

test("nenhum arquivo de empacotamento nem de integração cita o identificador antigo", async () => {
  const metadata = JSON.parse(await readFile(path.join(desktopRoot, "package.json"), "utf8"));
  assert.equal(metadata.desktopName, APP_IDENTIFIER);
  for (const file of [
    path.join(desktopRoot, "build", "installer.nsh"),
    path.join(dirname, "linux-desktop-integration.mjs"),
    path.join(dirname, "shipit-domain.mjs"),
    path.join(dirname, "desktop-distribution.mjs"),
  ]) {
    assert.doesNotMatch(await readFile(file, "utf8"), /com\.differentai\.openwork/, file);
  }
});

function isCommentLine(line) {
  const trimmed = line.trimStart();
  return trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*");
}

test("nenhum texto de interface dos idiomas cita OpenWork fora da atribuição de origem", async () => {
  const offenders = [];
  for (const name of (await readdir(localesDir)).filter((entry) => entry.endsWith(".ts"))) {
    const lines = (await readFile(path.join(localesDir, name), "utf8")).split(/\r?\n/);
    lines.forEach((line, index) => {
      const match = /^\s*"([^"]+)":\s*(.*)$/.exec(line);
      if (!match) return;
      const [, key, value] = match;
      if (LOCALE_ATTRIBUTION_KEYS.some((pattern) => pattern.test(key))) return;
      if (OPENWORK_WORD.test(value)) offenders.push(`${name}:${index + 1} ${key}`);
    });
  }
  assert.deepEqual(offenders, []);
});

async function listTsxFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await listTsxFiles(full));
    else if (entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx")) files.push(full);
  }
  return files;
}

test("nenhum componente da interface cita OpenWork fora da atribuição de origem", async () => {
  const appSrc = path.resolve(desktopRoot, "..", "app", "src");
  const offenders = [];
  for (const file of await listTsxFiles(appSrc)) {
    const lines = (await readFile(file, "utf8")).split(/\r?\n/);
    lines.forEach((line, index) => {
      if (isCommentLine(line) || line.trimStart().startsWith("{/*")) return;
      // Registro de diagnóstico no console e links externos do projeto de origem não são texto de interface.
      if (/console\.|openworklabs\.com/.test(line)) return;
      if (OPENWORK_WORD.test(line)) offenders.push(`${path.relative(appSrc, file)}:${index + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test("o código do servidor não lê variáveis OPENWORK_RAG_*", async () => {
  const ragDir = path.resolve(desktopRoot, "..", "server", "src", "workspace-rag");
  const offenders = [];
  for (const name of (await readdir(ragDir)).filter((entry) => entry.endsWith(".ts"))) {
    const lines = (await readFile(path.join(ragDir, name), "utf8")).split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/OPENWORK_RAG_/.test(line)) offenders.push(`${name}:${index + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test("nenhuma mensagem do processo principal cita OpenWork fora da atribuição de origem", async () => {
  const offenders = [];
  for (const name of (await readdir(dirname)).filter((entry) => entry.endsWith(".mjs") && !entry.includes(".test."))) {
    if (ELECTRON_ATTRIBUTION_FILES.has(name)) continue;
    const lines = (await readFile(path.join(dirname, name), "utf8")).split(/\r?\n/);
    lines.forEach((line, index) => {
      if (isCommentLine(line)) return;
      if (OPENWORK_WORD.test(line)) offenders.push(`${name}:${index + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});
