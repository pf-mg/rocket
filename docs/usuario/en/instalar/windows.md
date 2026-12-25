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

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-01-smartscreen.webp" alt="Blue Windows screen saying Windows protected your computer and Microsoft Defender SmartScreen prevented an unrecognized app, with the More info link" loading="lazy" decoding="async" width="538" height="509">
  <figcaption>On the SmartScreen screen, click <strong>More info</strong>.</figcaption>
</figure>

## Before you start

- From the official [Releases](https://github.com/pf-mg/rocket/releases) page, download the **MSI** installer `Rocket-win-x64-<version>.msi` or the fixed-name link `Rocket-win-x64.msi`.
- The `Rocket-win-x64-<version>.exe` file is the installer used by auto-update; either one works for a manual install and shows the same SmartScreen warning. The MSI is the recommended path.
- Check the SHA-256 and provenance as described in [installation and security warnings](doc:instalar/visao-geral).
- On organizational computers with managed Defender, AppLocker, or SmartScreen, check with your IT team before installing.

## 1. Run the installer

Double-click the downloaded `.msi` file. Because the file came from the internet, Windows may show a blue Microsoft Defender SmartScreen screen saying the application is unrecognized.

## 2. Click More info

On the **“Windows protected your PC”** screen, click **More info**. Do not close the window or disable SmartScreen.

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-02-smartscreen-detalhes.webp" alt="Expanded SmartScreen showing the Rocket-win-x64 installer, unknown publisher, and the Run anyway button" loading="lazy" decoding="async" width="542" height="506">
  <figcaption>After clicking <strong>More info</strong>, click <strong>Run anyway</strong>.</figcaption>
</figure>

> [!CAUTION]
> **Unknown publisher** is expected for an installer without a code signature. Only click **Run anyway** if the file came from the official Releases page and the SHA-256 matched.

## 3. Confirm Run anyway

After you click **More info**, Windows shows the application name and the **Unknown publisher** label. Click **Run anyway**.

## 4. Authorize and complete the installation

If **User Account Control** (UAC) appears asking whether the application can make changes to your device, confirm the name is Rocket and click **Yes**. Then follow the installer screens to completion.

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-03-setup-wizard-passo1.webp" alt="First Rocket Setup Wizard screen on Windows, with the Next button" loading="lazy" decoding="async" width="505" height="389">
  <figcaption>Rocket Setup Wizard on Windows.</figcaption>
</figure>

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-04-setup-wizard-passo3.webp" alt="Rocket Setup Wizard screen ready to install, with the Install button" loading="lazy" decoding="async" width="501" height="388">
  <figcaption>Review the options and click <strong>Install</strong> to start the installation.</figcaption>
</figure>

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-05-instalador-concluido.webp" alt="Final Rocket Setup Wizard screen on Windows, with the Finish button" loading="lazy" decoding="async" width="503" height="394">
  <figcaption>Complete the wizard by clicking <strong>Finish</strong>.</figcaption>
</figure>

## 5. Open Rocket

Open Rocket from the Start menu. On first launch, Rocket shows the **Welcome to Rocket** screen, which explains what a workspace is and offers **Choose a folder to get started** (or **View tutorials**). After you choose the folder, check the workspace name and click **Create Workspace**. The main window opens with the workspace and sessions sidebar, the conversation, and the Files panel.

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/windows-06-boas-vindas.webp" alt="Rocket welcome screen on Windows explaining what a workspace is, with the Choose a folder to get started button and the View tutorials link" loading="lazy" decoding="async" width="1176" height="819">
  <figcaption>On first launch, choose a folder to get started or browse the tutorials.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/instalacao/windows-07-app-workspace.webp" alt="Rocket main window on Windows with a workspace open, workspace and sessions sidebar, message box, and execution mode selector" loading="lazy" decoding="async" width="1181" height="824">
  <figcaption>Rocket's main window on Windows with the workspace open.</figcaption>
</figure>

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
