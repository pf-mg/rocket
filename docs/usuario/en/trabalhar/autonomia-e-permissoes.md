---
title: Autonomy and permissions
description: Understand the difference between agent permissions and the session autonomy mode.
order: 3
tags: autonomy, permissions, security, authorized folders
---
# Autonomy and permissions

Rocket separates two things:

- **Permissions** — what the agent may do on this computer and in this workspace. The execution engine and folder/tool settings decide this.
- **Autonomy** — how the agent handles permission requests during a task.

Autonomy **never expands** a permission blocked by the engine. It only avoids interruptions for what is already authorized.

## Autonomy modes

The selector sits in the message box next to the model:

| Mode | Behavior |
|---|---|
| **Supervised** | Every permission request is shown to you. |
| **Semi-autonomous** | Already authorized operations run without asking; the rest keeps waiting for you. |
| **Fully autonomous** | Runs the task to the end; unauthorized operations are blocked and logged without stopping to ask. |

New workspaces start in **Supervised** by default. Increase autonomy in **Settings → Permissions** when you trust the flow. For the step-by-step guide to the current session and the workspace default, see [how to change the default execution mode](doc:trabalhar/modo-de-execucao).

## Questions from the agent

When it needs a decision from you, the agent shows a question above the message box. Pick an option or type another answer.

If you do not want to answer, click **Dismiss**. The question is closed without an answer, including when the same card holds more than one, and the agent stops. Write a new message to say how to continue.

## Reviewing long tasks

At the end of long tasks, Rocket may present a summary of what was done and ask for your approval before finishing. Use **Approve** to accept the result or **Request adjustments** to describe what should change.

<figure class="doc-figure">
  <img src="../../imagens/app/windows-sessao-aprovacao.webp" alt="Rocket session on Windows showing the result of a video editing task with the Approve and Request adjustments options" loading="lazy" decoding="async" width="1180" height="827">
  <figcaption>On long tasks, you can approve the result or request adjustments before finishing.</figcaption>
</figure>

## Authorized folders

The agent only accesses the current workspace and folders you explicitly add. To add a folder:

1. Open **Settings → General** or the workspace authorized folders panel.
2. Add the folder that needs to be read or edited.
3. Go back to the conversation and ask again.

Avoid authorizing broad folders such as your entire home directory or the system root. Prefer the project folder.

## Permission packs

In **Settings → Permissions → Autonomous execution**, the packs say what the model may do on its own. They are the starting point of scheduled and batch tasks, which check every command. In **Semi-autonomous** or **Fully autonomous** conversations, they answer the permission requests of the engine: what it already allows without asking, such as commands inside the workspace in the default configuration, does not go through the packs. There are six. In a new workspace, **Look at files**, **Search the web** and **Use the browser** are on and the others are off. Batch tasks always start without the web and the browser:

| Pack | What it allows |
|---|---|
| **Look at files** | List, read, search and see the size of files. |
| **Organize files** | Create folders, copy, move and rename, never deleting or replacing anything. |
| **Convert documents and data** | PDF, Word, spreadsheets, XML, JSON and SQLite, with the programs installed on the computer. The screen shows which ones were found. |
| **Search the web** | Search and read pages. The content of the files may be sent to sites. |
| **Use the browser** | Open pages, click, fill in and download. The content of the files may be sent to sites. |
| **Run scripts** | Python, Node and PowerShell. |

The first three work only in the authorized folders. Rocket checks the whole command, combined ones included, and refuses what it cannot check safely. Deleting files and administrator privileges stay out of every pack.

> **Warning:** a script can do anything on the computer, including changing or deleting original files and using the internet. With **Run scripts** on, Rocket does not guarantee the protection of the originals.

When something is refused in an autonomous conversation, it explains what the model wanted to do and which pack allows it. **Open Permissions** takes you to the right screen. After turning the pack on, ask again.

The free list of commands is under **Advanced** and works together with the packs. It compares only the text of the command, without checking the folders. If you already had allowed commands, you keep the same list, and no pack is turned on by itself.

## Good practices

- Review permission requests before approving.
- Use semi-autonomous mode for repetitive, known tasks.
- Check produced files before sending or publishing.
- On institutional systems, keep the [browser guards](doc:trabalhar/arquivos-e-navegador) reviewed.

See also [workspace RAG](doc:recursos/rag-do-workspace) and [common problems](doc:problemas/comuns).
