---
title: RAG local do workspace
description: Indexe os documentos do workspace e mostre as fontes usadas nas respostas.
order: 2
tags: rag, busca, documentos, fontes
---
# RAG local do workspace

O **RAG local** transforma os documentos do workspace em uma base de consulta. Antes de responder, o agente recupera trechos relevantes e os injeta no contexto, mostrando as fontes usadas.

## O que é indexado

- Texto, Markdown e arquivos de código.
- PDF, DOCX, XLSX e PPTX.
- ZIPs com esses formatos, incluindo exportações do SEI.
- Pastas ignoradas automaticamente: `.git`, `node_modules`, `.rocket`, `.opencode`, binários e arquivos de segredo.

O índice fica em `.rocket/rag/` dentro do workspace, em um banco SQLite local. Ele é derivado dos arquivos e não é incluído em exportações nem no arquivamento do workspace.

## Ativar e configurar

1. Abra as configurações do workspace ou o status de RAG no cabeçalho da conversa.
2. Ative o RAG e escolha o provedor de embeddings. O Pleiades é o provedor institucional; também é possível usar um provedor local ou compatível com OpenAI.
3. Ajuste, se necessário, a quantidade de trechos recuperados (`topK`), o tamanho dos blocos e o limiar mínimo.
4. Aguarde a indexação inicial. A partir daí, alterações nos arquivos são atualizadas de forma incremental.

<figure class="doc-figure">
  <img src="../../imagens/app/rag-desabilitado.webp" alt="Cabeçalho da conversa do Rocket mostrando o aviso RAG desabilitado neste workspace ao passar o mouse sobre o indicador" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>O indicador no cabeçalho da conversa mostra quando o RAG está desabilitado neste workspace.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/app/rag-indexando.webp" alt="Cabeçalho da conversa do Rocket mostrando o indicador de progresso Indexando 26% durante a indexação do RAG" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Durante a indexação inicial, o cabeçalho mostra o progresso do RAG.</figcaption>
</figure>

## Limites e cuidados

- O limite inicial é de 100 MB por workspace e cerca de 1.000 documentos.
- Se o provedor de embeddings falhar ou demorar, a conversa continua sem RAG; o erro não bloqueia a resposta.
- Em pastas de rede compartilhada, o índice usa um modo de banco compatível com SMB/NFS; a validação real em cada ambiente depende da infraestrutura.
- Para respostas sensíveis, confira as fontes exibidas e abra o arquivo original.

## Quando usar

Use RAG quando o workspace tem muitos documentos e você fará perguntas repetidas sobre eles. Para um único arquivo pequeno, anexar o arquivo na conversa costuma ser mais direto.

Veja também [modelos de documentos](doc:recursos/modelos-de-documentos) e [permissões](doc:trabalhar/autonomia-e-permissoes).
