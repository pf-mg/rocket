---
title: Local workspace RAG
description: Index workspace documents and show the sources used in answers.
order: 2
tags: rag, search, documents, sources
---
# Local workspace RAG

**Local RAG** turns workspace documents into a queryable knowledge base. Before answering, the agent retrieves relevant passages and injects them into context, showing the sources used.

## What gets indexed

- Text, Markdown, and code files.
- PDF, DOCX, XLSX, and PPTX.
- ZIPs containing those formats, including SEI exports.
- Folders ignored automatically: `.git`, `node_modules`, `.rocket`, `.opencode`, binaries, and secret files.

The index lives in `.rocket/rag/` inside the workspace, in a local SQLite database. It is derived from the files and is not included in exports or workspace archiving.

## Enable and configure

1. Open the workspace settings or the RAG status in the conversation header.
2. Enable RAG and choose the embeddings provider. Pleiades is the institutional provider; a local or OpenAI-compatible provider also works.
3. Adjust the number of retrieved passages (`topK`), block size, and minimum threshold if needed.
4. Wait for the initial indexing. After that, file changes are updated incrementally.

<figure class="doc-figure">
  <img src="../../imagens/app/rag-desabilitado.webp" alt="Rocket conversation header showing the tooltip RAG disabled in this workspace when hovering over the indicator" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>The indicator in the conversation header shows when RAG is disabled in this workspace.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/app/rag-indexando.webp" alt="Rocket conversation header showing the Indexing 26% progress indicator during RAG indexing" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>During initial indexing, the header shows RAG progress.</figcaption>
</figure>

## Limits and care

- The initial limit is 100 MB per workspace and about 1,000 documents.
- If the embeddings provider fails or times out, the conversation continues without RAG; the error does not block the answer.
- On shared network folders, the index uses a database mode compatible with SMB/NFS; real validation in each environment depends on infrastructure.
- For sensitive answers, check the displayed sources and open the original file.

## When to use it

Use RAG when the workspace has many documents and you will ask repeated questions about them. For a single small file, attaching it to the conversation is usually more direct.

See also [document templates](doc:recursos/modelos-de-documentos) and [permissions](doc:trabalhar/autonomia-e-permissoes).
