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

<!-- pending capture: macos-01-dmg-arrastar-en.png — DMG window with the Rocket icon and the Applications shortcut, with an arrow pointing to the drag -->

## Before you start

- Download `Rocket-mac-arm64-<version>.dmg` only from the official [Releases](https://github.com/pf-mg/rocket/releases) page.
- Check the SHA-256 and provenance as described in [installation and security warnings](doc:instalar/visao-geral).
- You will need the Mac administrator password or Touch ID to authorize the application.

## 1. Open the DMG and drag Rocket to Applications

Double-click the downloaded DMG file. In the window that opens, drag the **Rocket** icon to the **Applications** folder. Wait for the copy to finish and eject the DMG.

## 2. Try to open it and click OK, not Move to Trash

Open the **Applications** folder and double-click **Rocket**. macOS will show a warning titled something like **“The Item Rocket-mac-arm64-… Was Not Opened”**, saying that Apple could not verify whether the item is free of malware.

Click **OK**. **Do not click “Move to Trash.”** The application has not been identified as malware; it simply has not been authorized by Gatekeeper yet.

> [!CAUTION]
> Never click **Move to Trash** in this warning. The file would be deleted and you would have to download the DMG again.

<!-- pending capture: macos-02-aviso-mover-para-lixo-en.png — "The Item Rocket-mac-arm64-... Was Not Opened" dialog; highlight OK and point out not to click Move to Trash -->

## 3. Authorize Rocket in System Settings

Open the Apple menu → **System Settings** → **Privacy & Security**. Scroll down to the **Security** section.

Find the message **“The app Rocket-mac-arm64-… was blocked to protect your Mac”** and click **Open Anyway**. Authenticate with Touch ID or the administrator password when macOS asks.

> [!NOTE]
> The **Open Anyway** button stays available for about an hour after the launch attempt. If it does not appear, open Rocket from Applications again and return to this screen.

<!-- pending capture: macos-03-ajustes-privacidade-seguranca-en.png — full System Settings > Privacy & Security > Security window with the Rocket notice and the Open Anyway button -->
<!-- pending capture: macos-04-abrir-mesmo-assim-detalhe-en.png — close-up of the "The app Rocket... was blocked to protect your Mac" row with the Open Anyway button -->

Do not change **Allow applications from** to accept applications from anywhere. The **Open Anyway** button releases Rocket without disabling Gatekeeper.

## 4. Confirm and open Rocket

If macOS asks for confirmation, choose **Open Anyway** or **Open**. Rocket should open on its start screen, where you choose or create a workspace.

<!-- pending capture: macos-05-autenticacao-en.png (optional) — macOS Touch ID or password prompt after clicking Open Anyway -->
<!-- pending capture: macos-06-app-aberto-en.png — first Rocket window open, with workspace selection -->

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
