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
- Each open file becomes a tab. With two or more open, use **Close all files** at the end of the tab bar; browser tabs stay open.
- Use the file tree to browse workspace folders.
- The agent only reads and writes where it has permission; it tells you when it needs access to an additional folder.

<figure class="doc-figure">
  <img src="../../imagens/app/arquivos-workspace.webp" alt="Rocket workspace Files panel listing folders, Markdown files, PDFs, and book covers" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>The <strong>Workspace files</strong> panel gathers the files from the current workspace folder.</figcaption>
</figure>

### Word, PowerPoint, and Excel

- **Word (`.docx`) and PowerPoint (`.pptx`)** files open formatted in the panel, read-only. The view is approximate: fonts, page breaks, animations, and some effects may differ from Office. Use **Open externally** when you need the exact result.
- **Excel (`.xlsx`)** files open in an editable grid, with one tab for each sheet in the file. Saving from Rocket keeps the values but removes formulas and formatting; to preserve them, edit in Excel. A dot on the tab marks unsaved edits, which are kept when you switch tabs while Rocket is open.
- Legacy `.doc`, `.ppt`, and `.xls` files, password-protected files, and very large files are not displayed.

For safety, the document opens isolated from the app: macros do not run, and images hosted on the internet are not loaded.

When generating documents in PDF, HTML, or Markdown, the artifact appears in the panel for review before you save or export it.

<figure class="doc-figure">
  <img src="../../imagens/app/resposta-com-arquivos.webp" alt="Completed Rocket response next to the open Workspace files panel, showing Markdown notes, images, and PDFs" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>After a task, generated or changed files appear in the panel next to the conversation.</figcaption>
</figure>

## Built-in browser

The built-in browser lets the agent open pages, read content, fill forms, and download files straight into the workspace. You can watch the tabs and step in whenever you want.

When a page opens a new tab or window, it also opens in Rocket, in the same conversation and with the same sign-in.

### Where the agent browses

By default, the agent browses only in Rocket's browser. When it uses the browser, the conversation shows a line where you can change that, even while it works:

- **Allow external browser** lets the agent open another browser, such as Chrome, in this conversation.
- **Browse only in Rocket again** takes the permission back.

The change applies from the agent's next action, and only to that conversation. If the agent tries to open another browser without permission, Rocket stops it and says so on the same line.

The restriction covers the usual ways of opening a browser, but it is not absolute: a script written by the agent can still open an external one.

### Safety guards

On institutional systems, actions considered destructive can be blocked automatically in agent-controlled tabs. Guards are configured under **Settings → Browser guards**, with example rules for systems such as SEI.

- Blocking applies only to **agent** actions.
- You can still act manually on the page.
- Review the rules before using automations on production systems.

## Usage tip

Ask the agent to open a page, extract a table, and save a file in the workspace. Then review the result in the files panel and confirm the data on the original page.

See also [document templates](doc:recursos/modelos-de-documentos) and [common problems](doc:problemas/comuns).
