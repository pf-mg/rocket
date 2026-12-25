---
title: Workspaces and sessions
description: Create, organize, archive, and resume workspaces and conversations.
order: 1
tags: workspace, sessions, organization
---
# Workspaces and sessions

## Workspaces

A workspace represents a folder on your computer. Everything the agent does in a conversation starts from that folder and any additionally authorized folders.

- To add one, use **+** next to **Workspaces** in the sidebar and choose the folder. The **Workspace name** field is filled in with the folder name and can be edited before you create it. The folder on disk is not renamed.
- Use the workspace **...** menu to rename, open settings, share, or archive.
- Archived workspaces leave the main list and remain available under **Archived**. Archiving does not delete files or conversations.

<figure class="doc-figure">
  <img src="../../imagens/app/menu-workspace.webp" alt="Rocket workspace menu with options Edit workspace, Rename workspace, Share, Show in Finder, New group, Archive workspace, and Remove workspace" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>The workspace <strong>...</strong> menu gathers editing, sharing, and archiving actions.</figcaption>
</figure>

You can also pin workspaces and sessions to find them quickly at the top of the sidebar.

## Sessions

Each session is a conversation with its own history. By default, the model and autonomy mode can be adjusted in the composer at any time.

- **New AI session** opens a new conversation in the selected workspace.
- The session **...** menu lets you rename, pin, move to a group, duplicate context, and archive.
- Archived sessions remain available under **Archived**.
- Session search (`Ctrl+Shift+F` or `⌘⇧F`) finds conversations by title and content.

## Context usage and compaction

The indicator next to the model picker shows how much of the model's context the conversation already uses. The number updates after each response and includes Rocket's instructions and tools.

- Click the indicator and then **Compact conversation**, or send `/compact`, to replace earlier messages with a summary in the model's context. They stay visible in the conversation.
- Automatic compaction does the same when the context is almost full, if the model's limit is known. To turn it off, open **Settings → Preferences** and turn off **Auto context compaction**.
- Older details may be left out of the summary. Repeat important information if the agent doesn't remember it.

If Rocket warns that the model's context is small, see [Use local models](doc:configurar/provedores-locais).

## Long tasks and computer sleep

In the desktop app, Rocket keeps the computer from going to sleep while an agent is working. The screen can still turn off, and normal sleep returns when the task finishes or waits for your answer. Closing a laptop lid may still suspend it.

To turn this off, open **Settings → Preferences** and switch off **Keep awake** in the **Power** section.

## App window

Rocket reopens at the size and position the window had when it was closed, including maximized. If the monitor used before is not connected, the window opens at the default size.

## Tips

- Use one workspace per project or set of documents.
- Split long work into separate sessions to keep context clear.
- Archiving keeps history on disk; unarchive when you want to resume.

See also [your first task](doc:comecar/primeira-tarefa) and [files and browser](doc:trabalhar/arquivos-e-navegador).
