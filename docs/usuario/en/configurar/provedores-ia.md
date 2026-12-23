---
title: AI providers
description: Connect providers, choose each model's origin, and understand when external cloud is used.
order: 3
tags: providers, models, external cloud, configuration, API key
---
# AI providers

Rocket uses the providers you configure to talk to AI models. Under **Settings → AI Providers** (also available from the **Models and providers** menu at the bottom of the sidebar), you can see available providers, connect new services, and choose which models appear in the composer.

<figure class="doc-figure">
  <img src="../../imagens/app/provedores-ia.webp" alt="Rocket Settings page for AI Providers showing available providers and a connected provider" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Under <strong>Settings → AI Providers</strong>, manage the providers available to Rocket.</figcaption>
</figure>

## Model origins

The model picker groups models by where inference runs:

- **On this computer** — local servers such as Ollama, LM Studio, or another OpenAI-compatible endpoint.
- **Institutional network** — models provided by the [Pleiades](doc:configurar/pleiades) server.
- **External cloud** — providers connected with an API key, when allowed by the inference policy.

<figure class="doc-figure">
  <img src="../../imagens/app/seletor-modelo.webp" alt="Rocket model picker open, showing a model grouped under External cloud and the Supervised execution mode" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>The model picker shows each model's origin; in this example, an <strong>External cloud</strong> model.</figcaption>
</figure>

## Connect a provider

1. Open **Settings → AI Providers**.
2. Choose the option to add or connect a provider and search for the service name.
3. Enter the requested API key or token and save.
4. Wait for confirmation that the provider is connected.
5. Return to the conversation and pick a model in the composer selector.

<figure class="doc-figure">
  <img src="../../imagens/app/conectar-provedor-busca.webp" alt="Rocket connect provider dialog with the provider search filled in" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Search for the provider in the connect dialog.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/app/conectar-provedor-chave.webp" alt="Rocket connect provider dialog with the masked API key field and the save button" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Enter the provider's API key; it is shown masked in the interface.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/app/provedor-conectado.webp" alt="Rocket screen with a confirmation notice that the provider is connected" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>After saving, Rocket confirms the provider connection.</figcaption>
</figure>

> [!CAUTION]
> Treat the API key like a password. Do not paste keys into prompts, issues, or screenshots, and revoke the key at the provider if it is exposed.

## External cloud and privacy

When using an **External cloud** model, the prompt text, attachments, and workspace context leave your computer and go to the connected provider. The first time this happens in a session, Rocket shows a notice with that information and points to where to change the model or configure other providers.

<figure class="doc-figure">
  <img src="../../imagens/app/aviso-nuvem-externa.webp" alt="Rocket notice explaining that an external cloud model sends the prompt text, attachments, and workspace context outside the computer" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Notice shown the first time an external cloud model is used.</figcaption>
</figure>

Local and Pleiades models do not show this notice. If the inference policy blocks external cloud, external providers are not available; see [configure Pleiades](doc:configurar/pleiades). For offline use, prefer [local models](doc:configurar/provedores-locais).

See also [your first task](doc:comecar/primeira-tarefa) and [workspace RAG](doc:recursos/rag-do-workspace).
