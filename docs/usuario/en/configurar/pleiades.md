---
title: Configure Pleiades
description: Connect Rocket to the institutional inference server and pick the available models.
order: 1
tags: pleiades, providers, institutional, models
---
# Configure Pleiades

**Pleiades** is the institutional distributed inference service. Rocket acts as a client: it queries the model list and sends conversations to the configured server.

## Before you start

You need the server address and credentials provided by the team operating Pleiades. The server must be reachable from your computer's network.

## Steps

1. Open the status menu at the bottom of the sidebar and choose **Configure Pleiades**.  
   You can also use the settings icon: **Library → Pleiades**.
2. In the **Pleiades server** section, enter the server URL and the application credential.
3. Wait for the check to finish. Once connected, Rocket lists the models offered by Pleiades.
4. Pick a model in the message box picker. Pleiades models show the **Institutional network** origin.

## Inference policy

Under **Library → Pleiades → Configuration → Inference policy** you decide whether external cloud providers may be used. Following the Pleiades policy lets your institution decide this for your installation.

If external cloud is blocked, Pleiades and local models keep working.

## Common problems

- **Server not configured** — check URL and credential; save again.
- **Models do not appear** — check whether the server is running and whether the credential can access the model list.
- **Certificate error on an internal network** — you may need to configure the system proxy or certificates; contact infrastructure staff.

If you need to work without a network, see [local providers](doc:configurar/provedores-locais).
