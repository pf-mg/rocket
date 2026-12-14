import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DEFAULT_BROWSER_GUARD_CONFIG,
  createBrowserGuards,
  loadBrowserGuardConfig,
  normalizeBrowserGuardConfig,
  resetBrowserGuardConfig,
  saveBrowserGuardConfig,
} from "./browser-guards.mjs";

const sei = "https://sei5.example.test/sei/controlador.php";
const guards = createBrowserGuards();

test("blocks known mutating SEI actions and leaves read and PDF actions alone", () => {
  for (const action of ["documento_alterar_recebido", "documento_alterar", "documento_excluir", "documento_assinar", "documento_assinar_documento", "documento_tramitar", "procedimento_concluir"]) {
    const blocked = guards.blockedNavigation(`${sei}?acao=${action}&id_documento=1`);
    assert.equal(blocked?.code, "protected_action", action);
    assert.equal(blocked.action, action);
  }
  for (const action of ["usuario_configurar", "usuario_alterar"]) {
    const blocked = guards.blockedNavigation(`${sei}?acao=${action}`);
    assert.equal(blocked?.code, "protected_action", action);
    assert.match(blocked.message, /settings page/);
  }
  for (const action of ["procedimento_trabalhar", "arvore_visualizar", "procedimento_visualizar", "documento_gerar_pdf", "documento_escolher_tipo"]) {
    assert.equal(guards.blockedNavigation(`${sei}?acao=${action}`), null, action);
  }
  assert.equal(guards.blockedNavigation("https://example.com/outro.php?acao=documento_excluir"), null);
  assert.equal(guards.blockedNavigation("https://outro.example.test/sei/controlador.php?acao=documento_excluir"), null);
  assert.equal(guards.blockedNavigation("not a url"), null);
});

test("recognizes destructive control labels without flagging ordinary actions", () => {
  for (const label of ["Salvar", "Consultar/Alterar Documento Externo", "Excluir", "Assinar Documento", "Concluir Processo", "Tramitar", "Cancelar", "Atualizar Andamento", "Configurações do Sistema"]) {
    const blocked = guards.blockedClick({ pageUrl: `${sei}?acao=procedimento_trabalhar`, label });
    assert.equal(blocked?.code, "protected_action", label);
    assert.equal(blocked.term.length > 0, true);
  }
  for (const label of ["Gerar PDF", "Pesquisar", "Baixar", "Visualizar", "Fechar", ""]) {
    assert.equal(guards.blockedClick({ pageUrl: `${sei}?acao=procedimento_trabalhar`, label }), null, label);
  }
  assert.equal(guards.blockedClick({ pageUrl: "https://example.com/form", label: "Salvar" }), null);
  assert.equal(guards.blockedClick(null), null);
});

test("blocks destructive clicks only on matching sites or links to protected actions", () => {
  assert.equal(guards.blockedClick({ pageUrl: `${sei}?acao=procedimento_trabalhar`, label: "Consultar/Alterar Documento Externo", href: null })?.code, "protected_action");
  assert.equal(guards.blockedClick({ pageUrl: `${sei}?acao=procedimento_trabalhar`, label: "icon", href: `${sei}?acao=documento_alterar_recebido&id_documento=1` })?.code, "protected_action");
  assert.equal(guards.blockedClick({ pageUrl: `${sei}?acao=procedimento_trabalhar`, label: "Gerar PDF", href: `${sei}?acao=documento_gerar_pdf` }), null);
});

test("hints apply to the SEI process page and carry the configured code", () => {
  const hints = guards.hintsFor(`${sei}?acao=procedimento_trabalhar`);
  assert.equal(hints[0]?.code, "sei_process_not_shared");
  assert.match(hints[0].message, /PROCESSO_NAO_COMPARTILHADO/);
  assert.equal(hints[0].color, "rgb(204, 158, 128)");
  assert.deepEqual(guards.hintsFor("https://example.com/sei/controlador.php"), []);
  assert.deepEqual(guards.hintsFor("https://sei5.example.test/sei/outro.php?acao=procedimento_trabalhar"), []);
});

test("custom site profiles are scoped to their domains, actions and labels", () => {
  const custom = createBrowserGuards({
    version: 1,
    sites: [
      {
        id: "painel",
        domains: ["painel.example.test", "*.example.test"],
        navigation: {
          path: "/admin/action",
          actionParam: "op",
          blockedActionPatterns: ["delete*"],
          offLimitsPatterns: ["settings"],
          mutatingMessage: "Blocked {action} on {host}.",
          offLimitsMessage: "Blocked page {action}.",
          clickBlockedMessage: "Link to {action} refused.",
        },
        labels: { blockedTerms: ["apagar", "remover"], message: "Label {term} refused." },
        hints: [{ code: "painel_locked", when: { selector: "span.locked", color: "rgb(1, 2, 3)", titlePrefix: "Painel -" }, message: "Painel is locked." }],
      },
    ],
  });
  const blocked = custom.blockedNavigation("https://painel.example.test/admin/action?op=deleteAll");
  assert.equal(blocked?.code, "protected_action");
  assert.equal(blocked.message, "Blocked deleteAll on painel.example.test.");
  assert.equal(custom.blockedNavigation("https://other.example.test/admin/action?op=deleteAll")?.code, "protected_action");
  assert.equal(custom.blockedNavigation("https://elsewhere.test/admin/action?op=deleteAll"), null);
  assert.equal(custom.blockedNavigation("https://painel.example.test/admin/action?op=view"), null);
  assert.equal(custom.blockedClick({ pageUrl: "https://painel.example.test/admin/action", label: "Apagar registro" })?.message, "Label apagar refused.");
  assert.equal(custom.blockedClick({ pageUrl: "https://elsewhere.test/form", label: "Apagar registro" }), null);
  assert.equal(custom.blockedClick({ pageUrl: "https://elsewhere.test/form", href: "https://painel.example.test/admin/action?op=deleteAll" })?.message, "Link to deleteAll refused.");
  const hints = custom.hintsFor("https://painel.example.test/admin/action?op=view");
  assert.equal(hints[0]?.code, "painel_locked");
  assert.equal(hints[0].titlePrefix, "Painel -");
  assert.deepEqual(custom.hintsFor("https://elsewhere.test/admin/action"), []);
  // The configuration is authoritative: a profile not listed is not guarded.
  assert.equal(custom.blockedNavigation(`${sei}?acao=documento_alterar`), null);
});

test("a config replaces the defaults as a whole; only the default config carries SEI", () => {
  const onlySei = createBrowserGuards({
    version: 1,
    sites: [{
      id: "sei",
      domains: ["sei.homolog.example.test"],
      navigation: { path: "/sei/controlador.php", actionParam: "acao", blockedActionPatterns: ["documento_excluir*"], offLimitsPatterns: [] },
      labels: { blockedTerms: ["excluir"] },
      hints: [],
    }],
  });
  assert.equal(onlySei.blockedNavigation(`${sei}?acao=documento_excluir`), null, "unlisted host is no longer covered");
  assert.equal(onlySei.blockedNavigation("https://sei.homolog.example.test/sei/controlador.php?acao=documento_excluir")?.code, "protected_action");
  assert.equal(onlySei.blockedNavigation("https://sei.homolog.example.test/sei/controlador.php?acao=documento_alterar"), null);
  assert.equal(createBrowserGuards(DEFAULT_BROWSER_GUARD_CONFIG).blockedNavigation(`${sei}?acao=documento_alterar`)?.code, "protected_action");
});

test("invalid configs are rejected and a bad file falls back to defaults with a warning", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rocket-browser-guards-"));
  try {
    const missing = loadBrowserGuardConfig(path.join(dir, "missing.json"));
    assert.deepEqual(missing.warnings, []);
    assert.equal(missing.config.sites.length, DEFAULT_BROWSER_GUARD_CONFIG.sites.length);

    const broken = path.join(dir, "broken.json");
    await writeFile(broken, "{ not json");
    const brokenResult = loadBrowserGuardConfig(broken);
    assert.equal(brokenResult.warnings.length, 1);
    assert.match(brokenResult.warnings[0], /not valid JSON/);
    assert.equal(createBrowserGuards(brokenResult.config).blockedNavigation(`${sei}?acao=documento_excluir`)?.code, "protected_action");

    const bad = path.join(dir, "bad.json");
    await writeFile(bad, JSON.stringify({ version: 1, sites: [{ id: "x", domains: [], navigation: {} }] }));
    const badResult = loadBrowserGuardConfig(bad);
    assert.equal(badResult.warnings.length, 1);
    assert.match(badResult.warnings[0], /rejected/);

    const good = path.join(dir, "good.json");
    await writeFile(good, JSON.stringify({ version: 1, sites: [{ id: "other", domains: ["other.test"], navigation: { path: "/x", actionParam: "a", blockedActionPatterns: ["go*"], offLimitsPatterns: [] }, labels: { blockedTerms: ["apagar"] }, hints: [] }] }));
    const goodResult = loadBrowserGuardConfig(good);
    assert.deepEqual(goodResult.warnings, []);
    const goodGuards = createBrowserGuards(goodResult.config);
    assert.equal(goodGuards.blockedNavigation("https://other.test/x?a=going")?.code, "protected_action");
    assert.equal(goodGuards.blockedNavigation(`${sei}?acao=documento_excluir`), null);

    const savedPath = path.join(dir, "saved.json");
    const saved = await saveBrowserGuardConfig(savedPath, { version: 1, sites: goodResult.config.sites });
    assert.equal(saved.sites[0].id, "other");
    const reloaded = loadBrowserGuardConfig(savedPath);
    assert.deepEqual(reloaded.warnings, []);
    assert.equal(reloaded.config.sites.length, 1);
    assert.equal(createBrowserGuards(reloaded.config).blockedNavigation("https://other.test/x?a=going")?.code, "protected_action");

    await assert.rejects(saveBrowserGuardConfig(savedPath, { version: 1, sites: [{ id: "x" }] }), /domains|navigation/);
    assert.equal(loadBrowserGuardConfig(savedPath).config.sites.length, 1, "an invalid save leaves the file untouched");

    const restored = await resetBrowserGuardConfig(savedPath);
    assert.equal(restored.sites[0].id, "sei");
    assert.deepEqual(loadBrowserGuardConfig(savedPath).warnings, []);
    assert.equal(loadBrowserGuardConfig(savedPath).config.sites[0].id, "sei");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  assert.throws(() => normalizeBrowserGuardConfig({ version: 2, sites: [] }), /version/);
  assert.throws(() => normalizeBrowserGuardConfig({ version: 1 }), /sites/);
  assert.throws(() => normalizeBrowserGuardConfig({ version: 1, sites: [
    { id: "dup", domains: ["a.test"], navigation: { path: "/x", actionParam: "a", blockedActionPatterns: ["b*"], offLimitsPatterns: [] }, labels: { blockedTerms: [] }, hints: [] },
    { id: "dup", domains: ["b.test"], navigation: { path: "/x", actionParam: "a", blockedActionPatterns: ["b*"], offLimitsPatterns: [] }, labels: { blockedTerms: [] }, hints: [] },
  ] }), /Duplicate/);
});
