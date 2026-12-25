---
title: Install on macOS
description: How to open the Rocket DMG on macOS Apple Silicon when Gatekeeper says the application could not be verified.
order: 2
tags: installation, macOS, Apple Silicon, Gatekeeper, DMG, Open Anyway
---
# Install on macOS

> [!NOTE]
> The current public installer is for **macOS Apple Silicon** (M1 chips or later). On Intel Macs, build Rocket from source or use an Apple Silicon machine.

macOS blocks applications downloaded from the internet that have not been signed and notarized by Apple. Because Rocket's public builds do not have that signature yet, the system shows a warning on the first launch attempt. The flow below authorizes Rocket only, without disabling Gatekeeper.

## Before you start

- Download `Rocket-mac-arm64-<version>.dmg` only from the official [Releases](https://github.com/pf-mg/rocket/releases) page.
- Check the SHA-256 and provenance as described in [installation and security warnings](doc:instalar/visao-geral).
- You will need the Mac administrator password or Touch ID to authorize the application.

## 1. Open the DMG and drag Rocket to Applications

Double-click the downloaded DMG file. In the window that opens, drag the **Rocket** icon to the **Applications** folder. Wait for the copy to finish and eject the DMG.

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/macos-01-dmg-arrastar.webp" alt="Rocket DMG window with an arrow pointing to drag the Rocket icon into the Applications folder" loading="lazy" decoding="async" width="540" height="300">
  <figcaption>Drag Rocket into the Applications folder.</figcaption>
</figure>

## 2. Try to open it and click OK, not Move to Trash

Open the **Applications** folder and double-click **Rocket**. macOS will show a warning titled something like **“The Item Rocket-mac-arm64-… Was Not Opened”**, saying that Apple could not verify whether the item is free of malware.

Click **OK**. **Do not click “Move to Trash.”** The application has not been identified as malware; it simply has not been authorized by Gatekeeper yet.

> [!CAUTION]
> Never click **Move to Trash** in this warning. The file would be deleted and you would have to download the DMG again.

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/macos-02-aviso-mover-para-lixo.webp" alt="macOS warning saying the Rocket item was not opened, with Move to Trash and OK buttons" loading="lazy" decoding="async" width="632" height="684">
  <figcaption>In the Gatekeeper warning, click <strong>OK</strong> — not <strong>Move to Trash</strong>.</figcaption>
</figure>

## 3. Authorize Rocket in System Settings

Open the Apple menu → **System Settings** → **Privacy & Security**. Scroll down to the **Security** section.

Find the message **“The app Rocket-mac-arm64-… was blocked to protect your Mac”** and click **Open Anyway**. Authenticate with Touch ID or the administrator password when macOS asks.

> [!NOTE]
> The **Open Anyway** button stays available for about an hour after the launch attempt. If it does not appear, open Rocket from Applications again and return to this screen.

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/macos-03-ajustes-privacidade-seguranca.webp" alt="macOS System Settings under Privacy & Security showing the notice that Rocket was blocked to protect the Mac and the Open Anyway button" loading="lazy" decoding="async" width="1600" height="1395">
  <figcaption>In the <strong>Security</strong> section, find the Rocket notice and the <strong>Open Anyway</strong> button.</figcaption>
</figure>

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/macos-04-abrir-mesmo-assim-detalhe.webp" alt="Close-up of the Security section showing that the Rocket app was blocked and the Open Anyway button" loading="lazy" decoding="async" width="1080" height="378">
  <figcaption>Detail of the Rocket notice with the <strong>Open Anyway</strong> button.</figcaption>
</figure>

Do not change **Allow applications from** to accept applications from anywhere. The **Open Anyway** button releases Rocket without disabling Gatekeeper.

## 4. Confirm and open Rocket

If macOS asks for confirmation, choose **Open Anyway** or **Open**.

On first launch, Rocket shows the **Welcome to Rocket** screen, which explains what a workspace is and offers **Choose a folder to get started** (or **View tutorials**). After you choose the folder, check the workspace name and click **Create Workspace**. The main window opens with the workspace and sessions sidebar, the conversation, and the Files panel.

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/macos-05-autenticacao.webp" alt="macOS dialog asking for Touch ID or an administrator password to allow Rocket to open" loading="lazy" decoding="async" width="630" height="630">
  <figcaption>Authenticate with Touch ID or an administrator password when macOS asks.</figcaption>
</figure>

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/macos-06-boas-vindas.webp" alt="Rocket welcome screen explaining what a workspace is, with the Choose a folder to get started button and the View tutorials link" loading="lazy" decoding="async" width="1180" height="820">
  <figcaption>On first launch, choose a folder to get started or browse the tutorials.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/app/nova-sessao-workspace.webp" alt="Rocket main window with a workspace open, workspace and sessions sidebar, message box, and execution mode selector" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Rocket's main window with the workspace open and the message box ready for the first request.</figcaption>
</figure>

## If something goes wrong

- **The warning does not show Rocket:** close the dialog and delete the file. Download it again only from the official Releases page and check the SHA-256.
- **macOS says the application is damaged:** delete the file, download it again, and check the SHA-256. Do not use commands to remove quarantine.
- **The Open Anyway button does not appear:** try opening Rocket from Applications again and return to System Settings → Privacy & Security.
- **The Mac is managed by your organization:** MDM policies may block non-notarized applications. Contact your IT team; do not bypass local policy.

## Verify the ad hoc signature (optional)

The public DMG has an ad hoc signature, which checks package integrity but does not replace Apple notarization. To verify it in Terminal:

```sh
codesign --verify --deep --strict /Applications/Rocket.app
```

If the command finishes without error messages, the package is intact. The Gatekeeper warning will keep appearing until the project obtains a Developer ID signature and notarization.

## Next steps

- [Your first task](doc:comecar/primeira-tarefa)
- [Installation and security warnings](doc:instalar/visao-geral)
- [Common problems](doc:problemas/comuns)
