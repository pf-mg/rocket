---
title: Use local models
description: Run models with Ollama or LM Studio, including with no internet connection.
order: 2
tags: local, ollama, lm studio, offline, providers
---
# Use local models

If you need to work offline or prefer inference on your own computer, use a local OpenAI-compatible server.

## Common options

- **Ollama** — install Ollama, pull a model, and keep the service running. The default address is `http://localhost:11434` (or `/v1` in OpenAI-compatible mode).
- **LM Studio** — start the local server in the app and use the address shown in the LM Studio window.
- **Another local server** — any endpoint compatible with the OpenAI chat and model list API.

## Configure in Rocket

1. Open the model/provider settings from the Library or the model picker.
2. Add an OpenAI-compatible provider with the local server address.
3. Go back to the conversation and choose the model in the picker. It appears with the **On this computer** origin.

Rocket does not download or start models by itself: the local server must be running before you send the request.

## Context of Ollama models

The context is how much the model can consider at once. Rocket's instructions and tools already take about 14 thousand tokens, and Ollama usually opens models with a smaller context on computers with little memory. When the text doesn't fit, it drops the excess without warning.

The indicator next to the model picker shows context usage and warns when the context is below 32K. In that case, click the indicator and then **Create 32K version**. Rocket creates a copy of the model in Ollama, ending in `rocket-32k`, and starts using it in the conversation. The copy doesn't download the model again, but it uses more memory when running. To remove it, use `ollama rm copy-name`. If you change the context size in Ollama itself, click the indicator and then **Refresh**: Rocket opens the model and reads the new size.

A model's context is only known after the first response, unless it is saved in the model itself. Learn more in [Workspaces and sessions](doc:trabalhar/workspace-e-sessoes).

## Offline tips

- Download the model while you have internet; after that, the local server works without a network.
- Rocket's help center is bundled in the app and remains available offline.
- Features that depend on external sites, such as opening pages in the built-in browser, still need access to those pages.
- [Workspace RAG](doc:recursos/rag-do-workspace) uses an embeddings provider; make sure one is available in offline mode.

## When to use Pleiades

Local models depend on your computer's capacity. For larger models and distributed inference on the institutional network, use [Pleiades](doc:configurar/pleiades).
