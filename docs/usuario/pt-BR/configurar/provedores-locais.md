---
title: Usar modelos locais
description: Execute modelos com Ollama ou LM Studio, inclusive sem conexão com a internet.
order: 2
tags: local, ollama, lm studio, offline, provedores
---
# Usar modelos locais

Se você precisa trabalhar offline ou prefere que a inferência aconteça no seu próprio computador, use um servidor local compatível com a API OpenAI.

## Opções comuns

- **Ollama** — instale o Ollama, baixe um modelo e mantenha o serviço em execução. O endereço padrão é `http://localhost:11434` (ou `/v1` no modo compatível com OpenAI).
- **LM Studio** — inicie o servidor local no aplicativo e use o endereço exibido na janela do LM Studio.
- **Outro servidor local** — qualquer endpoint compatível com o contrato de chat e lista de modelos da API OpenAI.

## Configurar no Rocket

1. Abra as configurações de modelo/provedores pela Biblioteca ou pelo seletor de modelo.
2. Adicione um provedor do tipo compatível com OpenAI com o endereço do servidor local.
3. Volte à conversa e escolha o modelo no seletor. Ele aparecerá com origem **Neste computador**.

O Rocket não baixa nem inicia modelos por conta própria: o servidor local precisa estar rodando antes do envio.

## Dicas para uso offline

- Baixe o modelo em um momento com internet; depois disso, o servidor local funciona sem rede.
- A central de ajuda do Rocket é empacotada no aplicativo e continua disponível offline.
- Recursos que dependem de sites externos, como abrir páginas no navegador integrado, continuam exigindo acesso à página correspondente.
- O [RAG do workspace](doc:recursos/rag-do-workspace) usa um provedor de embeddings; confirme que ele está disponível no modo offline.

## Quando usar o Pleiades

Modelos locais dependem da capacidade do seu computador. Para modelos maiores e inferência distribuída na rede institucional, use o [Pleiades](doc:configurar/pleiades).
