---
title: Autonomia e permissões
description: Entenda a diferença entre permissões do agente e o modo de autonomia da sessão.
order: 3
tags: autonomia, permissões, segurança, pastas autorizadas
---
# Autonomia e permissões

O Rocket separa duas coisas:

- **Permissões** — o que o agente pode fazer neste computador e neste workspace. Quem decide é o motor de execução e as configurações de pastas e ferramentas.
- **Autonomia** — como o agente trata os pedidos de permissão durante uma tarefa.

A autonomia **nunca amplia** uma permissão que o motor bloqueou. Ela só evita interrupções para aquilo que já foi autorizado.

## Modos de autonomia

O seletor fica na caixa de mensagem, ao lado do modelo:

| Modo | Comportamento |
|---|---|
| **Supervisionado** | Cada pedido de permissão é exibido para você responder. |
| **Semiautônomo** | O que já está autorizado roda sem perguntar; o restante continua aguardando você. |
| **Totalmente autônomo** | Executa a tarefa do início ao fim; operações não autorizadas são bloqueadas e registradas, sem interromper para perguntar. |

Novos workspaces começam em **Supervisionado** por padrão. Aumente a autonomia em **Configurações → Permissões** quando estiver confiante no fluxo. Para o passo a passo da sessão atual e do padrão do workspace, veja [como mudar o modo padrão de execução](doc:trabalhar/modo-de-execucao).

## Pastas autorizadas

O agente só acessa o workspace atual e pastas incluídas explicitamente. Para adicionar uma pasta:

1. Abra **Configurações → Geral** ou o painel de pastas autorizadas do workspace.
2. Adicione a pasta que precisa ser lida ou editada.
3. Volte à conversa e peça novamente a operação.

Evite autorizar pastas amplas como a pasta pessoal inteira ou a raiz do sistema. Prefira a pasta do projeto.

## Boas práticas

- Revise os pedidos de permissão antes de aprovar.
- Use o modo semiautônomo para tarefas repetitivas já conhecidas.
- Verifique os arquivos produzidos antes de enviar ou publicar.
- Em sistemas institucionais, mantenha as [guardas do navegador](doc:trabalhar/arquivos-e-navegador) revisadas.

Veja também [execução autônoma e batch](doc:problemas/comuns) e [RAG do workspace](doc:recursos/rag-do-workspace).
