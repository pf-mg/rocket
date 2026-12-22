---
title: Install on Windows
description: How to run the Rocket installer on Windows x64 when SmartScreen warns that the application is unrecognized.
order: 3
tags: installation, Windows, SmartScreen, Defender, MSI, Run anyway
---
# Install on Windows

> [!NOTE]
> The current public installer is for **Windows x64**.

Because Rocket's installers do not have a code signature yet, Windows may show the **“Windows protected your PC”** warning (SmartScreen) and list the publisher as **Unknown publisher**. The flow below authorizes Rocket only, without disabling SmartScreen or Defender.

<!-- pending capture: windows-01-smartscreen-en.png — blue "Windows protected your PC" screen with the More info button highlighted -->

## Before you start

- From the official [Releases](https://github.com/pf-mg/rocket/releases) page, download the **MSI** installer `Rocket-win-x64-<version>.msi` or the fixed-name link `Rocket-win-x64.msi`.
- The `Rocket-win-x64-<version>.exe` file is the installer used by auto-update; either one works for a manual install and shows the same SmartScreen warning. The MSI is the recommended path.
- Check the SHA-256 and provenance as described in [installation and security warnings](doc:instalar/visao-geral).
- On organizational computers with managed Defender, AppLocker, or SmartScreen, check with your IT team before installing.

## 1. Run the installer

Double-click the downloaded `.msi` file. Because the file came from the internet, Windows may show a blue Microsoft Defender SmartScreen screen saying the application is unrecognized.

## 2. Click More info

On the **“Windows protected your PC”** screen, click **More info**. Do not close the window or disable SmartScreen.

<!-- pending capture: windows-02-smartscreen-detalhes-en.png — expanded SmartScreen showing App Rocket-win-x64-..., Publisher: Unknown publisher, and the Run anyway button highlighted -->

> [!CAUTION]
> **Unknown publisher** is expected for an installer without a code signature. Only click **Run anyway** if the file came from the official Releases page and the SHA-256 matched.

## 3. Confirm Run anyway

After you click **More info**, Windows shows the application name and the **Unknown publisher** label. Click **Run anyway**.

## 4. Authorize and complete the installation

If **User Account Control** (UAC) appears asking whether the application can make changes to your device, confirm the name is Rocket and click **Yes**. Then follow the installer screens to completion.

<!-- pending capture: windows-03-uac-en.png — User Account Control prompt with the Rocket name and the Yes button highlighted -->
<!-- pending capture: windows-04-instalador-en.png (optional) — final MSI installer screen showing installation complete -->

## 5. Open Rocket

Open Rocket from the Start menu. On first launch, Rocket shows the **Welcome to Rocket** screen, which explains what a workspace is and offers **Choose a folder to get started** (or **View tutorials**). After you choose the folder, the main window opens with the workspace and sessions sidebar, the conversation, and the Files panel.

<!-- pending capture: windows-05-boas-vindas-en.png — "Welcome to Rocket" screen explaining workspaces, with the Choose a folder to get started button and View tutorials link -->
<!-- pending capture: windows-06-app-workspace-en.png — Rocket main window in use, with a workspace open, workspace and sessions sidebar, conversation, and Files panel -->

## On managed computers

Organizational machines with Defender, AppLocker, Group Policy, or SmartScreen may block the unsigned installer or application. In that case, do not bypass local policy: contact your IT team, build Rocket from source, or wait for a signed build.

The installer will be signed by the [SignPath Foundation](https://signpath.org) after the project is approved. Until then, the publisher appears as **Unknown publisher**. See the [code signing policy](https://github.com/pf-mg/rocket/blob/main/CODE_SIGNING.md).

## Verify the installer (optional)

In PowerShell, check the MSI hash against the release `SHA256SUMS.txt`:

```powershell
Get-FileHash .\Rocket-win-x64-<version>.msi -Algorithm SHA256
```

If you have the GitHub CLI:

```powershell
gh attestation verify .\Rocket-win-x64-<version>.msi --repo pf-mg/rocket
```

## Next steps

- [Your first task](doc:comecar/primeira-tarefa)
- [Installation and security warnings](doc:instalar/visao-geral)
- [Common problems](doc:problemas/comuns)
