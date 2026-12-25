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

## Contexto dos modelos do Ollama

O contexto é o quanto o modelo consegue considerar de uma vez. As instruções e ferramentas do Rocket já ocupam cerca de 14 mil tokens, e o Ollama costuma abrir modelos com contexto menor em computadores com pouca memória. Quando o texto não cabe, ele descarta o excesso sem avisar.

O indicador ao lado do seletor de modelo mostra o uso do contexto e avisa quando ele tem menos de 32K. Nesse caso, clique no indicador e em **Criar versão com 32K**. O Rocket cria no Ollama uma cópia do modelo, com o final `rocket-32k`, e passa a usá-la na conversa. A cópia não baixa o modelo de novo, mas usa mais memória ao funcionar. Para removê-la, use `ollama rm nome-da-copia`. Se você mudar o tamanho do contexto no próprio Ollama, clique no indicador e em **Atualizar**: o Rocket abre o modelo e lê o tamanho novo.

O contexto de um modelo só é conhecido depois da primeira resposta, quando não está gravado no próprio modelo. Saiba mais em [Workspace e sessões](doc:trabalhar/workspace-e-sessoes).

## Dicas para uso offline

- Baixe o modelo em um momento com internet; depois disso, o servidor local funciona sem rede.
- A central de ajuda do Rocket é empacotada no aplicativo e continua disponível offline.
- Recursos que dependem de sites externos, como abrir páginas no navegador integrado, continuam exigindo acesso à página correspondente.
- O [RAG do workspace](doc:recursos/rag-do-workspace) usa um provedor de embeddings; confirme que ele está disponível no modo offline.

## Quando usar o Pleiades

Modelos locais dependem da capacidade do seu computador. Para modelos maiores e inferência distribuída na rede institucional, use o [Pleiades](doc:configurar/pleiades).
