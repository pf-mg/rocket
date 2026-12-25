---
title: Workspace e sessões
description: Crie, organize, arquive e retome workspaces e conversas.
order: 1
tags: workspace, sessões, organização
---
# Workspace e sessões

## Workspaces

Um workspace representa uma pasta do seu computador. Tudo o que o agente faz em uma conversa parte dessa pasta e das pastas adicionais autorizadas.

- Para adicionar, use **+** ao lado de **Workspaces** na barra lateral e escolha a pasta. O campo **Nome do workspace** vem preenchido com o nome da pasta e pode ser editado antes de criar. A pasta no disco não é renomeada.
- Use o menu **...** do workspace para renomear, abrir configurações, compartilhar ou arquivar.
- Workspaces arquivados saem da lista principal e continuam disponíveis na seção **Arquivados**. Arquivar não apaga arquivos nem conversas.

<figure class="doc-figure">
  <img src="../../imagens/app/menu-workspace.webp" alt="Menu do workspace no Rocket com as opções Editar workspace, Renomear workspace, Compartilhar, Mostrar no Finder, Novo grupo, Arquivar workspace e Remover workspace" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>O menu <strong>...</strong> do workspace reúne as ações de edição, compartilhamento e arquivamento.</figcaption>
</figure>

Também é possível fixar workspaces e sessões para encontrá-los rapidamente no topo da barra lateral.

## Sessões

Cada sessão é uma conversa com histórico próprio. Por padrão, o modelo e o modo de autonomia podem ser ajustados no compositor a qualquer momento.

- **Nova sessão de IA** abre uma nova conversa no workspace selecionado.
- O menu **...** da sessão permite renomear, fixar, mover para um grupo, duplicar contexto e arquivar.
- Sessões arquivadas continuam acessíveis na seção **Arquivados**.
- A busca de sessões (`Ctrl+Shift+F` ou `⌘⇧F`) encontra conversas por título e conteúdo.

## Uso do contexto e compactação

O indicador ao lado do seletor de modelo mostra quanto do contexto do modelo a conversa já usa. O número é atualizado depois de cada resposta e inclui as instruções e ferramentas do Rocket.

- Clique no indicador e em **Compactar conversa**, ou envie `/compact`, para trocar as mensagens anteriores por um resumo no contexto do modelo. Elas continuam visíveis na conversa.
- A compactação automática faz o mesmo quando o contexto está quase cheio, se o limite do modelo for conhecido. Para desativar, abra **Configurações → Preferências** e desligue **Compactação automática de contexto**.
- Detalhes antigos podem ficar de fora do resumo. Repita as informações importantes se o agente não se lembrar delas.

Se o Rocket avisar que o contexto do modelo é pequeno, veja [Usar modelos locais](doc:configurar/provedores-locais).

## Tarefas longas e repouso do computador

No aplicativo desktop, o Rocket impede que o computador entre em repouso enquanto um agente trabalha. A tela ainda pode apagar, e o repouso volta ao normal quando a tarefa termina ou aguarda uma resposta sua. Fechar a tampa do notebook ainda pode suspendê-lo.

Para desativar, abra **Configurações → Preferências** e desligue **Manter o computador acordado**, na seção **Energia**.

## Janela do aplicativo

O Rocket reabre no tamanho e na posição em que a janela estava quando foi fechado, inclusive maximizada. Se o monitor usado antes não estiver conectado, a janela abre no tamanho padrão.

## Dicas

- Use um workspace por projeto ou conjunto de documentos.
- Divida trabalhos longos em sessões separadas para manter o contexto claro.
- Ao arquivar, o histórico permanece no disco; desarquive quando quiser retomar.

Veja também [sua primeira tarefa](doc:comecar/primeira-tarefa) e [arquivos e navegador](doc:trabalhar/arquivos-e-navegador).
