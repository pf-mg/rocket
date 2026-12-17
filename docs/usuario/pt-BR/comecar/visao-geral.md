---
title: Visão geral do Rocket
description: O que é o Rocket, onde a inferência acontece e o que permanece no seu computador.
order: 1
tags: visão geral, privacidade, inferência
---
# Visão geral do Rocket

O **Rocket** é um aplicativo desktop para conversar com modelos de IA e executar tarefas com agentes usando os arquivos do seu computador. Ele organiza o trabalho em **workspaces** (pastas locais), **sessões** (conversas) e uma **Biblioteca** de recursos reutilizáveis.

## Onde a inferência acontece

O Rocket não inclui um servidor de modelos. Ele se conecta a uma destas origens:

- **Neste computador** — Ollama, LM Studio ou outro servidor local compatível com a API OpenAI.
- **Rede institucional** — servidor [Pleiades](doc:configurar/pleiades), que fornece modelos e credenciais da instituição.
- **Nuvem externa** — provedores comerciais, quando permitidos pela política de inferência configurada.

O seletor de modelo mostra a origem de cada modelo. A política de inferência pode bloquear o uso de nuvem externa; nesse caso, modelos locais e do Pleiades continuam disponíveis.

## O que fica no seu computador

- Conversas, arquivos, configurações e índices de busca (RAG) permanecem no seu perfil local e no workspace.
- O Rocket não exige login para funcionar.
- Nada é enviado para a nuvem além das requisições de inferência feitas ao provedor que você escolher.
- O envio de feedback é opcional e sempre mostra antes o que será enviado.

## Próximos passos

- [Execute sua primeira tarefa](doc:comecar/primeira-tarefa).
- [Configure o Pleiades](doc:configurar/pleiades) ou [use um provedor local](doc:configurar/provedores-locais).
- Conheça o [workspace e as sessões](doc:trabalhar/workspace-e-sessoes).
