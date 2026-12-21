---
title: Installation and security warnings
description: Why macOS and Windows warn that Rocket is not verified, and how to install it safely.
order: 1
tags: installation, security, macOS, Windows, Gatekeeper, SmartScreen, signing, integrity
---
# Installation and security warnings

Rocket's public installers are not signed yet. For that reason, when you open the downloaded file, macOS or Windows may show warnings similar to those for unknown applications.

> [!IMPORTANT]
> Rocket's public installers are not signed yet. Rocket is an open-source project with no monetization and no budget to pay for Apple and Microsoft signing certificates. That is why macOS and Windows show generic security warnings. These warnings do not mean Rocket has been identified as malware: they appear because the system cannot confirm the publisher's identity. Download only from the official Releases page and check the SHA-256 before opening.

On Windows, the project plans to use free signing from the [SignPath Foundation](https://signpath.org) once approval is complete. On macOS, notarization requires a paid Apple Developer Program account. Until then, the warnings will keep appearing. See the repository's [code signing policy](https://github.com/pf-mg/rocket/blob/main/CODE_SIGNING.md).

## Choose your system

- [Install on macOS](doc:instalar/macos) — macOS Apple Silicon (M1 chips or later).
- [Install on Windows](doc:instalar/windows) — Windows x64.
- There is no validated Linux installer yet. You can run Rocket from source, following the repository README.

## Before opening, check

1. Did I download the file directly from the official [Releases](https://github.com/pf-mg/rocket/releases) page?
2. Does the file name match the published version: `Rocket-mac-arm64-<version>.dmg`, `Rocket-win-x64-<version>.msi`, or `Rocket-win-x64-<version>.exe`?
3. Does the file's SHA-256 match the `SHA256SUMS.txt` file from the same release?
4. If you have the GitHub CLI installed, does `gh attestation verify <file> --repo pf-mg/rocket` confirm the build provenance?
5. Does the system warning name Rocket specifically, and did I open the installer myself?

## Verify integrity

Each release publishes a `SHA256SUMS.txt` file. Download it next to the installer.

On macOS, compare the DMG hash with the matching line in the file:

```sh
shasum -a 256 Rocket-mac-arm64-<version>.dmg
```

On Windows, in PowerShell:

```powershell
Get-FileHash .\Rocket-win-x64-<version>.msi -Algorithm SHA256
```

Both values must match. If they differ, delete the file and download it again from the official page.

If you use the GitHub CLI, you can also verify build provenance:

```sh
gh attestation verify <file> --repo pf-mg/rocket
```

## What not to do

> [!WARNING]
> Do not permanently disable Gatekeeper, SmartScreen, or Microsoft Defender. Do not remove the macOS quarantine attribute with `xattr -dr com.apple.quarantine`. On computers managed by MDM, AppLocker, or institutional policy, do not bypass local policy: contact your IT team.

The macOS **Open Anyway** button and the Windows **Run anyway** button authorize **this specific application**, once. They do not require weakening the system's protection for other files.

## If you prefer not to authorize an unsigned application

The decision is yours. If your environment requires signed software only, your alternatives are:

- build Rocket from source, following the repository README;
- wait for a signed build;
- check your organization's IT policy.

## Next steps

Choose the guide for your system:

- [Install on macOS](doc:instalar/macos)
- [Install on Windows](doc:instalar/windows)

After Rocket opens, continue to [your first task](doc:comecar/primeira-tarefa).
