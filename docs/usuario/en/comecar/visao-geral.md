---
title: Rocket overview
description: What Rocket is, where inference runs, and what stays on your computer.
order: 1
tags: overview, privacy, inference
---
# Rocket overview

**Rocket** is a desktop application for talking to AI models and running agent tasks with files on your computer. It organizes work into **workspaces** (local folders), **sessions** (conversations), and a **Library** of reusable resources.

## Where inference runs

Rocket does not bundle a model server. It connects to one of these origins:

- **On this computer** — Ollama, LM Studio, or another local OpenAI-compatible server.
- **Institutional network** — a [Pleiades](doc:configurar/pleiades) server providing your organization's models and credentials.
- **External cloud** — commercial providers, when allowed by the configured inference policy.

The model picker shows the origin of each model. The inference policy can block external cloud providers; local and Pleiades models keep working.

## What stays on your computer

- Conversations, files, settings, and search indexes (RAG) stay in your local profile and workspace.
- Rocket requires no sign-in to work.
- Nothing is sent to the cloud beyond the inference requests made to the provider you choose.
- Feedback is optional and always shows what will be sent before submission.

## Next steps

- [Run your first task](doc:comecar/primeira-tarefa).
- [Configure Pleiades](doc:configurar/pleiades) or [use a local provider](doc:configurar/provedores-locais).
- Learn about [workspaces and sessions](doc:trabalhar/workspace-e-sessoes).
