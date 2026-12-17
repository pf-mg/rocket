---
title: Biblioteca e prompts
description: Use a Biblioteca para acessar skills, plugins, comandos, prompts e modelos de documentos.
order: 1
tags: biblioteca, prompts, skills, plugins, comandos
---
# Biblioteca e prompts

A **Biblioteca** reúne recursos reutilizáveis no escopo do workspace ou globais. Abra pelo atalho na barra lateral direita ou pelo menu de configurações.

## O que fica na Biblioteca

- **Prompts** — textos reutilizáveis com variáveis, tags, favoritos, busca e contagem de uso.
- **Skills** — packs de instruções para fluxos específicos, importáveis de pasta ou ZIP.
- **Plugins e comandos** — extensões que adicionam ferramentas e comandos ao agente.
- **Servidores MCP** — conexões com ferramentas externas.
- **Modelos de documentos** — templates visuais para gerar documentos e apresentações.
- **Configuração de provedores** — Pleiades, provedores locais e política de inferência.

## Biblioteca de Prompts

Em **Configurações → Biblioteca de Prompts** (ou no menu `+` da caixa de mensagem):

1. Crie um prompt com nome, descrição, conteúdo e tags.
2. Use variáveis como `{{cliente}}` ou `{{data:date}}`; o Rocket mostra um formulário antes de inserir.
3. Filtre por tags ou busque pelo texto.
4. Use **Inserir** para jogar o conteúdo no compositor ou **Inserir e enviar** para enviar na hora.
5. Exporte e importe o conjunto em JSON para fazer backup ou compartilhar.

Prompts globais ficam disponíveis em todos os workspaces.

## Skills e plugins

Skills definem instruções e memória operacional para tarefas repetíveis. Plugins adicionam ferramentas ao motor. Importe apenas conteúdo confiável: uma skill ou plugin pode orientar o agente a executar ações no seu workspace.

## Dica

Comece com dois ou três prompts que você usa toda semana. Prompts curtos e específicos costumam funcionar melhor do que textos longos.

Veja também [modelos de documentos](doc:recursos/modelos-de-documentos) e [RAG do workspace](doc:recursos/rag-do-workspace).
