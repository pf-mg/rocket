---
title: Your first task
description: Pick a workspace and a model, send a request, and review the result.
order: 2
tags: first task, getting started, workspace, model
---
# Your first task

You can ask Rocket to do something in just a few steps.

## 1. Choose or create a workspace

A **workspace** is a folder on your computer. The agent can read and write only in authorized locations. On first launch, Rocket explains what a workspace is and lets you choose a folder to get started and adjust the workspace name; to read ahead, use **View tutorials**. In the sidebar, choose an existing workspace or click **+** to add a folder.

To edit documents in another folder, see [authorized folders and permissions](doc:trabalhar/autonomia-e-permissoes).

<figure class="doc-figure">
  <img src="../../imagens/app/tour-boas-vindas.webp" alt="Rocket guided welcome tour with a card explaining the workspaces area in the sidebar" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>During the guided tour, Rocket introduces the workspace and the main parts of the interface.</figcaption>
</figure>

## 2. Choose a model

Use the model picker in the message box. If the list is empty or the model is unavailable:

- for the institutional network, [configure Pleiades](doc:configurar/pleiades);
- for offline use, [configure a local provider](doc:configurar/provedores-locais).

The first time you send a prompt with an external cloud model, Rocket shows a notice explaining that the prompt text, attachments, and workspace context leave this computer. The dialog also points to where to change the model, where to configure other providers in **Settings → AI Providers**, and how to start the Ollama tutorial from the Library. Local and Pleiades models do not show this notice.

<figure class="doc-figure">
  <img src="../../imagens/app/aviso-nuvem-externa.webp" alt="Rocket warning dialog explaining that an external cloud model sends the prompt text, attachments, and workspace context outside this computer" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Notice shown the first time an external cloud model is used.</figcaption>
</figure>

## 3. Choose an autonomy mode

Next to the model, the autonomy selector controls what the agent can do without asking for confirmation:

- **Supervised** — shows every permission request to you.
- **Semi-autonomous** — runs what is already authorized and asks for the rest.
- **Fully autonomous** — runs to completion using only authorized operations, without stopping to ask.

New workspaces start in **Supervised** by default. See details in [autonomy and permissions](doc:trabalhar/autonomia-e-permissoes) and the step-by-step guide in [how to change the default execution mode](doc:trabalhar/modo-de-execucao).

<figure class="doc-figure">
  <img src="../../imagens/app/nova-sessao-workspace.webp" alt="Rocket message box with the model selector and the Supervised execution mode selector next to it" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>In the composer, choose the model and execution mode before sending the request.</figcaption>
</figure>

## 4. Send a request

Type what you need and press Enter. Examples:

> Summarize the files in this folder and list the points that need attention.

> Create a `summary.md` file with the decisions from the meeting described in `notes.txt`.

> Open the indicated site in the built-in browser and extract the schedule table.

The agent may ask for permission to read files, run commands, or open pages. Reply in the conversation.

<figure class="doc-figure">
  <img src="../../imagens/app/sessao-executando.webp" alt="Rocket session in progress showing executed commands and task progress" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Session in progress: Rocket shows executed commands and task progress.</figcaption>
</figure>

## 5. Review the result

Files created or changed appear in the **Files** panel on the right. You can open, compare, and export the result before continuing.

<figure class="doc-figure">
  <img src="../../imagens/app/resposta-concluida.webp" alt="Completed Rocket response listing the Markdown files and covers adjusted in the workspace" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Completed response listing what was changed in the workspace.</figcaption>
</figure>

On long tasks, such as this video editing example on Windows, the final response can include a summary of what was done, the generated file, and a diagram of the result.

<figure class="doc-figure">
  <img src="../../imagens/app/windows-resultado-video.webp" alt="Rocket final response on Windows for a video editing task, with a summary of the steps and a timeline diagram of the final file" loading="lazy" decoding="async" width="1182" height="827">
  <figcaption>Example result of a long task: summary, generated file, and diagram.</figcaption>
</figure>

## If something goes wrong

- No models available: check the provider and credentials.
- Access denied to a folder: add it to authorized folders.
- Interrupted response: check whether the inference server is running and try again.

More cases in [common problems](doc:problemas/comuns).
