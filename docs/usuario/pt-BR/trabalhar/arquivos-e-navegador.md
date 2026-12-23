---
title: Arquivos e navegador
description: Acompanhe artefatos no painel de arquivos e use o navegador integrado com guardas de proteção.
order: 2
tags: arquivos, navegador, artefatos, guardas
---
# Arquivos e navegador

Na borda direita da conversa há atalhos para os painéis de **Arquivos**, **Navegador** (no aplicativo desktop) e **Biblioteca**.

## Painel de arquivos

O painel de arquivos reúne os artefatos produzidos ou alterados na sessão: documentos, planilhas, apresentações, páginas HTML, imagens e outros arquivos do workspace.

- Abra um item para visualizar ou comparar versões.
- Use a árvore de arquivos para navegar pelas pastas do workspace.
- O agente só lê e escreve onde houver permissão; ele informa quando precisa de acesso a uma pasta adicional.

<figure class="doc-figure">
  <img src="../../imagens/app/arquivos-workspace.webp" alt="Painel Arquivos do workspace no Rocket com a lista de pastas, arquivos Markdown, PDFs e capas de livros" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>O painel de <strong>Arquivos do workspace</strong> reúne os arquivos da pasta atual do workspace.</figcaption>
</figure>

Ao gerar documentos em PDF, HTML ou Markdown, o artefato aparece no painel para revisão antes de salvar ou exportar.

<figure class="doc-figure">
  <img src="../../imagens/app/resposta-com-arquivos.webp" alt="Resposta concluída no Rocket ao lado do painel Arquivos do workspace aberto, mostrando notas Markdown, imagens e PDFs" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Depois de uma tarefa, os arquivos gerados ou alterados aparecem no painel ao lado da conversa.</figcaption>
</figure>

## Navegador integrado

O navegador integrado permite que o agente abra páginas, leia conteúdo, preencha formulários e baixe arquivos diretamente para o workspace. Você acompanha as abas e pode intervir quando quiser.

### Guardas de proteção

Em sistemas institucionais, ações consideradas destrutivas podem ser bloqueadas automaticamente nas abas controladas pelo agente. Os bloqueios são configurados em **Configurações → Guardas do navegador**, com exemplos de regras para sistemas como o SEI.

- O bloqueio vale apenas para ações **do agente**.
- Você continua podendo agir manualmente na página.
- Revise as regras antes de usar automações em sistemas de produção.

## Dica de uso

Peça ao agente para abrir uma página, extrair uma tabela e salvar um arquivo no workspace. Depois revise o resultado no painel de arquivos e confirme os dados na página original.

Veja também [modelos de documentos](doc:recursos/modelos-de-documentos) e [problemas comuns](doc:problemas/comuns).
