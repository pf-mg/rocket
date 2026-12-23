---
title: How to change the default execution mode
description: Choose the autonomy mode for the current session and set the default for future sessions in Settings → Permissions.
order: 4
tags: autonomy, execution mode, default, permissions, supervised, semi-autonomous, fully autonomous
---
# How to change the default execution mode

Rocket lets you choose how the agent handles permission requests in two different places:

- **in the current session**, through the selector in the message box;
- **in the workspace default**, under **Settings → Permissions**, which applies to future sessions.

The two choices are independent: changing the mode in the current session does not change the default, and changing the default does not overwrite a session that already has its own mode.

## 1. Choose the mode for the current session

1. Open or create a session.
2. In the message box, next to the model selector, click the **Execution mode** selector.
3. Choose one of the three modes.

| Mode | What it does |
|---|---|
| **Supervised** | Shows every permission request for you to answer. |
| **Semi-autonomous** | Runs already authorized operations without asking; the rest keeps waiting for you. |
| **Fully autonomous** | Runs to completion using only authorized operations; unauthorized operations are blocked and logged without stopping to ask. |

The change applies only to the current session. No mode expands permissions blocked by the engine; autonomy only avoids interruptions for what is already authorized.

## 2. Set the default for future sessions

1. At the bottom of the sidebar, open the status menu and choose **Settings**.
2. In the Settings sidebar, open **Permissions**.
3. Under **Autonomous execution defaults**, in the **Default execution mode** section, select the desired mode. The change is saved automatically.
4. Return to the conversation. New sessions in the workspace start in the chosen mode.

The default is per workspace. If you switch workspaces, check **Settings → Permissions** again to use a different default mode.

<figure class="doc-figure">
  <img src="../../imagens/app/menu-status.webp" alt="Status menu at the bottom of the Rocket sidebar with the Settings item among the options" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>The status menu at the bottom of the sidebar gives access to <strong>Settings</strong>.</figcaption>
</figure>

## When to use each mode

- Use **Supervised** to explore a new workspace or handle sensitive tasks.
- Use **Semi-autonomous** for repetitive tasks where you already trust the authorized operations.
- Use **Fully autonomous** only when the workspace permission policy has been reviewed and you want long tasks to run without interruptions.

See also [autonomy and permissions](doc:trabalhar/autonomia-e-permissoes) and [your first task](doc:comecar/primeira-tarefa).
