---
title: Files and browser
description: Track artifacts in the files panel and use the built-in browser with safety guards.
order: 2
tags: files, browser, artifacts, guards
---
# Files and browser

On the right edge of the conversation are shortcuts for the **Files**, **Browser** (in the desktop app), and **Library** panels.

## Files panel

The files panel gathers artifacts produced or changed in the session: documents, spreadsheets, presentations, HTML pages, images, and other workspace files.

- Open an item to preview or compare versions.
- Use the file tree to browse workspace folders.
- The agent only reads and writes where it has permission; it tells you when it needs access to an additional folder.

<figure class="doc-figure">
  <img src="../../imagens/app/arquivos-workspace.webp" alt="Rocket workspace Files panel listing folders, Markdown files, PDFs, and book covers" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>The <strong>Workspace files</strong> panel gathers the files from the current workspace folder.</figcaption>
</figure>

When generating documents in PDF, HTML, or Markdown, the artifact appears in the panel for review before you save or export it.

<figure class="doc-figure">
  <img src="../../imagens/app/resposta-com-arquivos.webp" alt="Completed Rocket response next to the open Workspace files panel, showing Markdown notes, images, and PDFs" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>After a task, generated or changed files appear in the panel next to the conversation.</figcaption>
</figure>

## Built-in browser

The built-in browser lets the agent open pages, read content, fill forms, and download files straight into the workspace. You can watch the tabs and step in whenever you want.

### Safety guards

On institutional systems, actions considered destructive can be blocked automatically in agent-controlled tabs. Guards are configured under **Settings → Browser guards**, with example rules for systems such as SEI.

- Blocking applies only to **agent** actions.
- You can still act manually on the page.
- Review the rules before using automations on production systems.

## Usage tip

Ask the agent to open a page, extract a table, and save a file in the workspace. Then review the result in the files panel and confirm the data on the original page.

See also [document templates](doc:recursos/modelos-de-documentos) and [common problems](doc:problemas/comuns).
