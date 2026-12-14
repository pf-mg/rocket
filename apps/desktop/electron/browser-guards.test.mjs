import assert from "node:assert/strict";
import test from "node:test";

import { blockedClick, blockedNavigation, dangerousControlLabel, isSeiControllerUrl } from "./browser-guards.mjs";

const sei = "https://sei5.example.test/sei/controlador.php";

test("blocks known mutating SEI actions and leaves read and PDF actions alone", () => {
  for (const action of ["documento_alterar_recebido", "documento_alterar", "documento_excluir", "documento_assinar", "documento_assinar_documento", "documento_tramitar", "procedimento_concluir"]) {
    const blocked = blockedNavigation(`${sei}?acao=${action}&id_documento=1`);
    assert.equal(blocked?.code, "protected_action", action);
    assert.equal(blocked.action, action);
  }
  for (const action of ["usuario_configurar", "usuario_alterar"]) {
    const blocked = blockedNavigation(`${sei}?acao=${action}`);
    assert.equal(blocked?.code, "protected_action", action);
    assert.match(blocked.message, /settings page/);
  }
  for (const action of ["procedimento_trabalhar", "arvore_visualizar", "procedimento_visualizar", "documento_gerar_pdf", "documento_escolher_tipo"]) {
    assert.equal(blockedNavigation(`${sei}?acao=${action}`), null, action);
  }
  assert.equal(blockedNavigation("https://example.com/outro.php?acao=documento_excluir"), null);
  assert.equal(blockedNavigation("not a url"), null);
  assert.equal(isSeiControllerUrl("https://sei5.example.test/sip/login.php"), false);
});

test("recognizes destructive control labels without flagging ordinary actions", () => {
  for (const label of ["Salvar", "Consultar/Alterar Documento Externo", "Excluir", "Assinar Documento", "Concluir Processo", "Tramitar", "Cancelar", "Atualizar Andamento", "Configurações do Sistema"]) {
    assert.ok(dangerousControlLabel(label), label);
  }
  for (const label of ["Gerar PDF", "Pesquisar", "Baixar", "Visualizar", "Fechar", ""]) {
    assert.equal(dangerousControlLabel(label), null, label);
  }
});

test("blocks destructive clicks only on SEI pages or links to protected SEI actions", () => {
  assert.equal(blockedClick({ pageUrl: `${sei}?acao=procedimento_trabalhar`, label: "Consultar/Alterar Documento Externo", href: null })?.code, "protected_action");
  assert.equal(blockedClick({ pageUrl: `${sei}?acao=procedimento_trabalhar`, label: "icon", href: `${sei}?acao=documento_alterar_recebido&id_documento=1` })?.code, "protected_action");
  assert.equal(blockedClick({ pageUrl: `${sei}?acao=procedimento_trabalhar`, label: "Gerar PDF", href: `${sei}?acao=documento_gerar_pdf` }), null);
  assert.equal(blockedClick({ pageUrl: "https://example.com/form", label: "Salvar" }), null);
  assert.equal(blockedClick(null), null);
});
