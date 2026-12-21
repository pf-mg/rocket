<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0B0C0E,55:2A2410,100:D4AF37&height=130&section=header" alt="" width="100%" />

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/app/public/rocket-mark-dark.svg" />
    <img src="apps/app/public/rocket-mark.svg" alt="Rocket icon" height="64" align="absmiddle" />
  </picture>
  Rocket
</h1>

<p><em>Institutional desktop harness for AI</em></p>

<img src="https://img.shields.io/badge/status-under%20development-D4AF37?style=for-the-badge" alt="Under development" />
<img src="https://img.shields.io/badge/Electron-Desktop-47848F?style=for-the-badge&logo=electron&logoColor=white" alt="Electron Desktop" />
<img src="https://img.shields.io/badge/Node.js-24-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 24" />
<br />
<a href="https://github.com/pf-mg/pleiades"><img src="https://img.shields.io/badge/Pleiades-external%20integration-0B0C0E?style=for-the-badge" alt="External Pleiades integration" /></a>
<img src="https://img.shields.io/badge/Interface-pt--BR%20%7C%20English-2A2410?style=for-the-badge" alt="Portuguese and English interface" />
<img src="https://img.shields.io/badge/License-MIT-D4AF37?style=for-the-badge" alt="MIT License" />

<br /><br />

[Português (Brasil)](README.md) | **English**

<br />

**[🧭 Overview](#-overview)** ·
**[✨ Features](#-features)** ·
**[📦 Installation](#-installation-for-users)**
<br />
**[🚀 Getting started](#-getting-started)** ·
**[🧩 Ecosystem](#-ecosystem-and-integrations)** ·
**[🔒 Control and privacy](#-control-and-privacy)**
<br />
**[📚 Documentation](#-documentation)** ·
**[🔧 Development](#-development)** ·
**[📍 Status](#-status-and-tracking)** ·
**[📄 License](#-license)**

</div>

---

> An institutional desktop application for working with AI agents and models on your computer, with control over where inference happens.

## 🧭 Overview

**Rocket** is a desktop *harness*, derived from the open-source part of [OpenWork](https://github.com/different-ai/openwork), for chatting with AI models, organizing workspaces and running tasks with agents and tools. The interface is available in Brazilian Portuguese and English, with its own visual identity.

It is designed for **local-first**, institutional use: it can use models running on your own computer, an institutional inference service (such as [Pleiades](https://github.com/pf-mg/pleiades)) or, when allowed by local policy, external cloud providers. Rocket does not require you to run models locally, and it does not include the inference server: that responsibility belongs to [Pleiades](https://github.com/pf-mg/pleiades) or to the configured provider.

## ✨ Features

- **Workspaces and sessions.** Organize files, conversations and settings by workspace. Sessions and workspaces can be archived without deleting data.
- **Models and providers.** Use local models (such as Ollama or LM Studio), the institutional [Pleiades](https://github.com/pf-mg/pleiades) service or OpenAI-compatible endpoints. The model selector groups entries by origin: **On this computer**, **Institutional network** and **External cloud**.
- **Agents and tools.** The agent works with workspace files, the terminal, the built-in browser, MCPs, plugins, skills and commands.
- **Supervised autonomy.** Choose between supervised, semi-autonomous and fully autonomous execution in the composer, with a policy for permissions, directories and allowed artifact types.
- **Library.** Manage skills, plugins, MCPs, commands, agents and document templates at workspace or global scope. Skills can be imported from a folder or ZIP file and accumulate operational memory across runs.
- **Prompt library.** Store global prompts with variables, tags, favorites, search, usage counts, and JSON import/export.
- **Document and presentation templates.** Create and edit templates with AI assistance and generate consistently styled PDF, HTML and Markdown documents.
- **Artifacts and viewers.** View PDFs, images, Markdown, JSON/XML trees and Mermaid or GraphViz diagrams; export responses and tables in different formats.
- **Built-in browser.** Open tabs, observe and interact with pages, download files to the workspace, and use guards that protect against destructive actions on institutional systems such as SEI.
- **Local workspace RAG.** Index workspace documents into a local SQLite database — including PDF, DOCX, XLSX, PPTX and SEI export ZIPs — and show the sources used in each answer.
- **Batch execution.** Run long tasks with dependencies, artifact validation, an execution journal and explicit resume.
- **Local isolation.** The macOS Apple Silicon package includes an optional mandatory sandbox mode with a local microVM, enabled explicitly; see the [sandbox documentation](docs/sandbox-local.md) for requirements and limitations.

## 📦 Installation for users

Prebuilt distributions are published on **[Releases](https://github.com/pf-mg/rocket/releases)**. You do not need to clone the repository or install Node.js, pnpm or Bun to use Rocket.

> [!IMPORTANT]
> Current public builds have **no Apple distribution signature and no Windows publisher certificate** — this is an open-source project with no monetization and no budget for those signatures. Read the instructions below and the [code signing policy](CODE_SIGNING.md) before installing.

> [!NOTE]
> Published versions appear under Releases. If the list is still empty, the project is preparing its first release — see the [Roadmap](ROADMAP.md). The native package with the most complete validation is the macOS Apple Silicon DMG; the Windows x64 build does not include the mandatory sandbox.

### 🍎 macOS Apple Silicon

1. Download `Rocket-mac-arm64-<version>.dmg` from the Releases page.
2. Open the DMG and drag **Rocket** to the **Applications** folder.
3. On first launch, Gatekeeper may block the app with a warning that Apple could not verify it. Click **OK/Done** (not **Move to Trash**), open **System Settings → Privacy & Security**, find the Rocket notice under **Security** and click **Open Anyway**. Authenticate with your password or Touch ID and open Rocket again. The button stays available for about an hour after the launch attempt.
4. Open Rocket and select or create a local workspace.

The Apple Silicon package opens in Rocket's standard interface. The mandatory local sandbox remains included as an explicit option (for example, with `ROCKET_MANDATORY_SANDBOX=1`) and requires virtualization support on the Mac. Provisioning, file transfer details and limitations are covered in [Local sandbox](docs/sandbox-local.md) (in Portuguese). If your Mac blocks un-notarized software or you prefer not to authorize an un-notarized build, compile from source (see [Development](#-development)) or check your IT policy. **Do not** remove the quarantine attribute or disable Gatekeeper.

### 🪟 Windows x64

1. From the Releases page, download the **MSI** installer `Rocket-win-x64-<version>.msi` (or the fixed-name link `Rocket-win-x64.msi`, which always points to the latest published version). `Rocket-win-x64-<version>.exe` is the installer used by auto-update; either one works for a manual install.
2. Run the installer. Because it is not code-signed yet, Windows may show **“Windows protected your PC”** (SmartScreen): click **More info → Run anyway**. The publisher appears as “Unknown publisher” until SignPath Foundation approval.
3. Finish the installation and open Rocket; select or create a local workspace.

The Windows x64 build does not include the macOS microVM mandatory sandbox. Corporate machines with Defender, AppLocker or SmartScreen may block the unsigned installer or app; do not bypass local policy — compile from source or wait for a signed build. The installer will be signed by SignPath Foundation after project approval; see [Code signing policy](CODE_SIGNING.md).

### ✅ Verify integrity

Each release publishes a `SHA256SUMS.txt` file. On macOS, place it next to the installer and run `shasum -a 256 -c SHA256SUMS.txt`. On Windows, compare the value with `Get-FileHash .\Rocket-win-x64-<version>.exe -Algorithm SHA256`. In public repositories, build provenance can also be checked with `gh attestation verify <file> --repo pf-mg/rocket`.

### 🐧 Linux and other platforms

There is no validated native installer for Linux yet. You can run the application from source; see [Development](#-development).

## 🚀 Getting started

1. **Create a workspace.** Choose a local folder for the project or set of documents you will work with.
2. **Configure inference.** Use a local provider, the institutional [Pleiades](https://github.com/pf-mg/pleiades) service or another OpenAI-compatible endpoint. For [Pleiades](https://github.com/pf-mg/pleiades), enter the URL, application credential and models in the Pleiades panel in the Library.
3. **Choose the model and autonomy mode.** The model is selected next to the prompt box; the autonomy mode applies to the current session.
4. **Chat and produce.** Ask for analyses, file edits, browser research, document generation or automations. Answers and artifacts can be reviewed, exported and saved to the workspace.
5. **Optionally enable workspace features.** Configure local RAG, import skills or create document templates in the Library.

## 🧩 Ecosystem and integrations

Rocket is part of a set of complementary projects:

```mermaid
flowchart LR
    R["🚀 Rocket<br/>Desktop"] --> P["⚙️ Pleiades<br/>Distributed inference"]
    W["💬 Rocket-Web<br/>Corporate chatbot"] --> P
    R -.-> L["💻 Local providers<br/>Ollama, LM Studio etc."]
    P --> M["🖥️ Institutional<br/>models and GPUs"]
    click P "https://github.com/pf-mg/pleiades"
    click W "https://github.com/pf-mg/rocket-web"
```

### ⚙️ [Pleiades](https://github.com/pf-mg/pleiades)

**[Pleiades](https://github.com/pf-mg/pleiades)** is the separate project responsible for the server, nodes and distributed inference infrastructure. Rocket acts as a client: it identifies the service, queries available models and sends chat requests. The known contract uses `/v1/app-version`, `/models` and `/v1/chat/completions`; the effective version should be tracked with the [Pleiades](https://github.com/pf-mg/pleiades) project.

### 💬 [Rocket-Web](https://github.com/pf-mg/rocket-web)

**[Rocket-Web](https://github.com/pf-mg/rocket-web)** is an evolution of an older OpenWebUI version (a fork) aimed at a corporate chatbot and user API key configuration. It also integrates with [Pleiades](https://github.com/pf-mg/pleiades) as a client.

### 🔌 Other providers

Besides [Pleiades](https://github.com/pf-mg/pleiades), Rocket can use local loopback models such as Ollama and LM Studio, as well as OpenAI-compatible endpoints. External cloud providers are clearly marked in the interface and can be blocked by the inference policy.

## 🔒 Control and privacy

- **Visible inference origin.** Local and institutional models stay quiet; external cloud usage gets its own visual marker and can be blocked in **Library → Pleiades → Settings → Inference policy**.
- **Permissions separate from autonomy.** Autonomy only responds to permission requests already authorized; engine deny rules are never widened.
- **Data in the workspace and local profile.** Conversations, files, settings and RAG indexes stay in your installation, except for what you choose to share.
- **Browser guards.** Actions considered destructive on configured systems can be blocked in tabs controlled by the agent.
- **Institutional proxy.** Forwarding through the system proxy can be enabled by local configuration; see [System proxy](docs/proxy-do-sistema.md) (in Portuguese).

## 📚 Documentation

| Document | Contents |
|---|---|
| [Roadmap](ROADMAP.md) | Major milestones and next steps |
| [Changelog](CHANGELOG.md) | Changes recorded in this repository |
| [Project decisions](docs/DECISIONS.md) | Architecture and product decisions |
| [Rocket, Pleiades and Rocket-Web architecture](docs/arquitetura-rocket-pleiades-openwebui.md) | Integrated view of the ecosystem |
| [Autonomous and batch execution](docs/execucao-autonoma.md) | Autonomy modes, permissions, batches and execution journal |
| [Prompt library and variables](docs/biblioteca-de-prompts.md) | Global prompts, variables, tags and import/export |
| [Document and presentation templates](docs/modelos-de-documentos.md) | Specification and use of document templates |
| [Local workspace RAG](docs/rag-workspace.md) | Local indexing, supported formats and sources |
| [Skill Memory](docs/skill-memory.md) | Persistent operational memory for skills |
| [Local sandbox](docs/sandbox-local.md) | Requirements, file transfer and sandbox limitations |
| [System proxy](docs/proxy-do-sistema.md) | Engine connections forwarded through the system proxy |
| [Directory restriction review](docs/revisao-restricoes-diretorios.md) | Analysis of environment directory restrictions |
| [Code signing policy](CODE_SIGNING.md) | Signing status, Gatekeeper, SmartScreen, SignPath and integrity verification |

## 🔧 Development

The code preserves internal names inherited from the open-source OpenWork base, such as the `@openwork/*` packages, to reduce changes relative to upstream. The main structure is:

| Path | Contents |
|---|---|
| `apps/desktop/` | 🖥️ Electron shell, packaging and system integration |
| `apps/app/` | 🎨 Rocket React interface |
| `apps/server/` | ⚙️ OpenWork sidecar used by the desktop app and engine plugins |
| `packages/` | 📦 Shared packages, sandbox, templates, types and utilities |
| `docs/` | 📚 Technical documentation and decisions |

### 🧰 Requirements

Use **Node.js 24** (`.nvmrc`), **pnpm 11.4.0** (`packageManager`) and **Bun**. Bun is required because the `apps/server` build uses `bun build` to bundle the OpenCode plugins.

### ▶️ Setup and run

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Development scripts work on macOS, Linux and Windows (PowerShell or cmd).

### ✅ Validate

```sh
pnpm build
pnpm typecheck
pnpm test:core
pnpm --filter @openwork/app exec bun test tests/pleiades-adapter.test.ts
```

The build also compiles the native desktop helper. Adapter tests do not replace a test against a real [Pleiades](https://github.com/pf-mg/pleiades) instance.

### 🍎 Package for macOS Apple Silicon

```sh
# Local test DMG, ZIP, and latest-mac.yml with ad hoc signing (-teste-local suffix)
pnpm --filter @openwork/desktop run package:rocket:mac --local

# Distribution DMG, ZIP, and latest-mac.yml with ad hoc signing (not notarized)
pnpm --filter @openwork/desktop run package:rocket:mac:unsigned

# Signed and notarized distribution DMG, ZIP, and latest-mac.yml
pnpm --filter @openwork/desktop run package:rocket:mac
```

`--unsigned` keeps the release names (`Rocket-mac-arm64-<version>.dmg` etc.) without requiring a Developer ID; it is the artifact used in the public flow without signing budget and requires the **Open Anyway** confirmation described under [Installation](#-installation-for-users). The command without a suffix requires a **Developer ID Application** identity in the keychain and `ROCKET_NOTARY_KEYCHAIN_PROFILE` pointing to a valid `notarytool` profile. If there is more than one identity, select its hash with `ROCKET_MAC_SIGN_IDENTITY`. See [Local sandbox](docs/sandbox-local.md) (in Portuguese) for the complete flow.

### 🪟 Package for Windows x64

```sh
pnpm --filter @openwork/desktop run package:rocket:win
```

Runs on Windows x64 and writes the MSI installer `Rocket-win-x64-<version>.msi` (plus the fixed-name copy `Rocket-win-x64.msi`), the NSIS installer `Rocket-win-x64-<version>.exe`, its `.blockmap` and `latest.yml` to `apps/desktop/dist-rocket-win`, still without Authenticode signing. The `.github/workflows/release.yml` workflow builds macOS and Windows on public GitHub-hosted runners, generates `SHA256SUMS.txt`, attests build provenance in public repositories and creates a **draft** GitHub Release. Windows signing through SignPath is enabled by the variables described in [CODE_SIGNING.md](CODE_SIGNING.md).

### 🔄 Workflow

**Plan → Execute → Review → Deliver → Record**

- **Plan:** major milestones in `ROADMAP.md`; detailed tasks in Issues when created.
- **Execute and review:** small changes, with code review and relevant evidence.
- **Deliver:** record only versions actually published in `CHANGELOG.md`.
- **Record:** decisions in `docs/DECISIONS.md` and technical history alongside the code.

## 📍 Status and tracking

Rocket is under institutional development by UGE/SR/PF/MG. The first public version (`1.0.0-beta.1`) is a prerelease, and the stable `1.0.0` will follow; follow the [Roadmap](ROADMAP.md), the [Changelog](CHANGELOG.md) and the [Releases](https://github.com/pf-mg/rocket/releases) page.

## 📄 License

The project preserves the license of the open-source base and the licenses of third-party components. Rocket is derived from the open-source part of OpenWork (Copyright 2026-present Different AI, Inc., licensed under MIT); the upstream `ee/` directory is not part of this distribution. See [LICENSE](LICENSE), [NOTICE.md](NOTICE.md) (origin and third-party components), [LICENSES/](LICENSES/) and [REUSE.toml](REUSE.toml).

<div align="center">
<img src="https://capsule-render.vercel.app/api?type=waving&color=0:D4AF37,45:2A2410,100:0B0C0E&height=110&section=footer" alt="" width="100%" />
</div>
