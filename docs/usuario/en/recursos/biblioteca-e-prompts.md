---
title: Library and prompts
description: Use the Library to access skills, plugins, commands, prompts, and document templates.
order: 1
tags: library, prompts, skills, plugins, commands
---
# Library and prompts

The **Library** gathers reusable resources scoped to the workspace or globally. Open it from the right-hand sidebar shortcut or the settings menu.

## What lives in the Library

- **Prompts** — reusable texts with variables, tags, favorites, search, and usage counts.
- **Skills** — instruction packs for specific workflows, importable from a folder or ZIP.
- **Plugins and commands** — extensions that add tools and commands to the agent.
- **MCP servers** — connections to external tools.
- **Document templates** — visual templates for generating documents and presentations.
- **Provider configuration** — Pleiades, local providers, and the inference policy.

## Prompt library

Under **Settings → Prompt library** (or the message box `+` menu):

1. Create a prompt with a name, description, content, and tags.
2. Use variables like `{{client}}` or `{{date:date}}`; Rocket shows a form before inserting.
3. Filter by tags or search by text.
4. Use **Insert** to place the content in the composer or **Insert and send** to send it right away.
5. Export and import the set as JSON for backup or sharing.

Global prompts are available in every workspace.

## Skills and plugins

Skills define instructions and operational memory for repeatable tasks. Plugins add tools to the engine. Import only trusted content: a skill or plugin can guide the agent to perform actions in your workspace.

## Tip

Start with two or three prompts you use every week. Short, specific prompts usually work better than long texts.

See also [document templates](doc:recursos/modelos-de-documentos) and [workspace RAG](doc:recursos/rag-do-workspace).
