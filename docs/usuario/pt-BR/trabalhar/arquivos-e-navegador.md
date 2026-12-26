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
- Cada arquivo aberto vira uma aba. Com dois ou mais abertos, use **Fechar todos os arquivos**, no fim da barra de abas; as abas do navegador continuam abertas.
- Use a árvore de arquivos para navegar pelas pastas do workspace.
- O agente só lê e escreve onde houver permissão; ele informa quando precisa de acesso a uma pasta adicional.

<figure class="doc-figure">
  <img src="../../imagens/app/arquivos-workspace.webp" alt="Painel Arquivos do workspace no Rocket com a lista de pastas, arquivos Markdown, PDFs e capas de livros" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>O painel de <strong>Arquivos do workspace</strong> reúne os arquivos da pasta atual do workspace.</figcaption>
</figure>

### Word, PowerPoint e Excel

- **Word (`.docx`) e PowerPoint (`.pptx`)** abrem formatados no painel, só para leitura. A visualização é aproximada: fontes, quebras de página, animações e alguns efeitos podem diferir do Office. Use **Abrir externamente** quando precisar do resultado exato.
- **Excel (`.xlsx`)** abre em uma grade editável, com uma aba para cada planilha do arquivo. Salvar pelo Rocket mantém os valores, mas remove fórmulas e formatação; para preservá-las, edite no Excel. Um ponto na aba indica edições não salvas, que são mantidas ao trocar de aba enquanto o Rocket estiver aberto.
- Arquivos `.doc`, `.ppt` e `.xls` antigos, arquivos com senha e arquivos muito grandes não são exibidos.

Por segurança, o documento é aberto isolado do aplicativo: macros não são executadas e imagens hospedadas na internet não são carregadas.

Ao gerar documentos em PDF, HTML ou Markdown, o artefato aparece no painel para revisão antes de salvar ou exportar.

<figure class="doc-figure">
  <img src="../../imagens/app/resposta-com-arquivos.webp" alt="Resposta concluída no Rocket ao lado do painel Arquivos do workspace aberto, mostrando notas Markdown, imagens e PDFs" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Depois de uma tarefa, os arquivos gerados ou alterados aparecem no painel ao lado da conversa.</figcaption>
</figure>

## Navegador integrado

O navegador integrado permite que o agente abra páginas, leia conteúdo, preencha formulários e baixe arquivos diretamente para o workspace. Você acompanha as abas e pode intervir quando quiser.

Quando uma página abre uma nova aba ou janela, ela também abre no Rocket, na mesma conversa e com o mesmo login.

### Onde o agente navega

Por padrão, o agente navega só no navegador do Rocket. Quando ele usa o navegador, a conversa mostra uma linha com a opção de mudar isso, mesmo durante a execução:

- **Permitir navegador externo** libera o agente para abrir outro navegador, como o Chrome, nesta conversa.
- **Voltar a navegar só no Rocket** desfaz a permissão.

A mudança vale a partir da próxima ação do agente e só para aquela conversa. Se ele tentar abrir outro navegador sem permissão, o Rocket impede e avisa na mesma linha.

A trava cobre as formas comuns de abrir um navegador, mas não é uma barreira absoluta: um script criado pelo agente ainda pode abrir um navegador externo.

### Guardas de proteção

Em sistemas institucionais, ações consideradas destrutivas podem ser bloqueadas automaticamente nas abas controladas pelo agente. Os bloqueios são configurados em **Configurações → Guardas do navegador**, com exemplos de regras para sistemas como o SEI.

- O bloqueio vale apenas para ações **do agente**.
- Você continua podendo agir manualmente na página.
- Revise as regras antes de usar automações em sistemas de produção.

## Dica de uso

Peça ao agente para abrir uma página, extrair uma tabela e salvar um arquivo no workspace. Depois revise o resultado no painel de arquivos e confirme os dados na página original.

Veja também [modelos de documentos](doc:recursos/modelos-de-documentos) e [problemas comuns](doc:problemas/comuns).
