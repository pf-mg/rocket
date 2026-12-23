---
title: Como mudar o modo padrão de execução
description: Escolha o modo de autonomia da sessão atual e defina o padrão para as próximas sessões em Configurações → Permissões.
order: 4
tags: autonomia, modo de execução, padrão, permissões, supervisionado, semiautônomo, totalmente autônomo
---
# Como mudar o modo padrão de execução

O Rocket permite escolher como o agente trata pedidos de permissão em dois lugares diferentes:

- **na sessão atual**, pelo seletor da caixa de mensagem;
- **no padrão do workspace**, em **Configurações → Permissões**, que vale para as próximas sessões.

As duas escolhas são independentes: mudar o modo na sessão atual não altera o padrão, e mudar o padrão não sobrescreve uma sessão que já tem um modo próprio.

## 1. Escolher o modo na sessão atual

1. Abra ou crie uma sessão.
2. Na caixa de mensagem, ao lado do seletor de modelo, clique no seletor **Modo de execução**.
3. Escolha um dos três modos.

| Modo | O que faz |
|---|---|
| **Supervisionado** | Mostra cada pedido de permissão para você responder. |
| **Semiautônomo** | Executa sem perguntar o que já está autorizado; o restante continua aguardando você. |
| **Totalmente autônomo** | Executa até o fim usando apenas o que está autorizado; operações não autorizadas são bloqueadas e registradas, sem interromper para perguntar. |

A mudança vale apenas para a sessão atual. Nenhum modo amplia permissões que o motor bloqueou; a autonomia só evita interrupções para o que já foi autorizado.

## 2. Definir o padrão para as próximas sessões

1. No rodapé da barra lateral, abra o menu de status e escolha **Configurações**.
2. Na barra lateral de Configurações, abra **Permissões**.
3. Em **Padrões da execução autônoma**, na seção **Modo padrão de execução**, selecione o modo desejado. A alteração é salva automaticamente.
4. Volte para a conversa. As próximas sessões do workspace começam no modo definido.

O padrão é por workspace. Ao trocar de workspace, confira **Configurações → Permissões** novamente se quiser outro modo padrão.

<figure class="doc-figure">
  <img src="../../imagens/app/menu-status.webp" alt="Menu de status no rodapé da barra lateral do Rocket com o item Configurações entre as opções" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>O menu de status no rodapé da barra lateral dá acesso a <strong>Configurações</strong>.</figcaption>
</figure>

## Quando usar cada um

- Use **Supervisionado** para explorar um workspace novo ou executar tarefas sensíveis.
- Use **Semiautônomo** para tarefas repetitivas em que você já confia nas operações autorizadas.
- Use **Totalmente autônomo** apenas quando a política de permissões do workspace estiver revisada e você quiser tarefas longas sem interrupções.

Veja também [autonomia e permissões](doc:trabalhar/autonomia-e-permissoes) e [sua primeira tarefa](doc:comecar/primeira-tarefa).
