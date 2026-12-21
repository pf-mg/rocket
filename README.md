<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0B0C0E,55:2A2410,100:D4AF37&height=130&section=header" alt="" width="100%" />

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/app/public/rocket-mark-dark.svg" />
    <img src="apps/app/public/rocket-mark.svg" alt="Ícone do Rocket" height="64" align="absmiddle" />
  </picture>
  Rocket
</h1>

<p><em>Harness desktop institucional para IA</em></p>

<img src="https://img.shields.io/badge/status-em%20desenvolvimento-D4AF37?style=for-the-badge" alt="Em desenvolvimento" />
<img src="https://img.shields.io/badge/Electron-Desktop-47848F?style=for-the-badge&logo=electron&logoColor=white" alt="Electron Desktop" />
<img src="https://img.shields.io/badge/Node.js-24-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 24" />
<br />
<a href="https://github.com/pf-mg/pleiades"><img src="https://img.shields.io/badge/Pleiades-integra%C3%A7%C3%A3o%20externa-0B0C0E?style=for-the-badge" alt="Integração externa com Pleiades" /></a>
<img src="https://img.shields.io/badge/Interface-pt--BR%20%7C%20English-2A2410?style=for-the-badge" alt="Interface pt-BR e inglês" />
<img src="https://img.shields.io/badge/Licen%C3%A7a-MIT-D4AF37?style=for-the-badge" alt="Licença MIT" />

<br /><br />

**Português (Brasil)** | [English](README.en.md)

<br />

**[🧭 Visão geral](#-visão-geral)** ·
**[✨ Funcionalidades](#-funcionalidades)** ·
**[📦 Instalação](#-instalação-para-usuários)**
<br />
**[🚀 Primeiros passos](#-primeiros-passos)** ·
**[🧩 Ecossistema](#-ecossistema-e-integrações)** ·
**[🔒 Controle e privacidade](#-controle-e-privacidade)**
<br />
**[📚 Documentação](#-documentação)** ·
**[🔧 Desenvolvimento](#-desenvolvimento)** ·
**[📍 Status](#-status-e-acompanhamento)** ·
**[📄 Licença](#-licença)**

</div>

---

> Aplicativo desktop institucional para trabalhar com agentes e modelos de IA no seu computador, com controle sobre onde a inferência acontece.

## 🧭 Visão geral

O **Rocket** é um *harness* desktop, derivado da parte aberta do [OpenWork](https://github.com/different-ai/openwork), para conversar com modelos de IA, organizar workspaces e executar tarefas com agentes e ferramentas. A interface é em português do Brasil e em inglês, com identidade visual própria.

Ele foi pensado para um uso **local-first** e institucional: pode usar modelos executados no próprio computador, um serviço de inferência da instituição (como o [Pleiades](https://github.com/pf-mg/pleiades)) ou, quando permitido pela política local, provedores de nuvem externa. O Rocket não exige que você execute os modelos localmente e também não inclui o servidor de inferência: essa responsabilidade é do [Pleiades](https://github.com/pf-mg/pleiades) ou do provedor configurado.

## ✨ Funcionalidades

- **Workspaces e sessões.** Organize arquivos, conversas e configurações por workspace. Sessões e workspaces podem ser arquivados sem apagar dados.
- **Modelos e provedores.** Use modelos locais (como Ollama ou LM Studio), o serviço institucional [Pleiades](https://github.com/pf-mg/pleiades) ou endpoints compatíveis com OpenAI. O seletor agrupa os modelos por origem: **Neste computador**, **Rede institucional** e **Nuvem externa**.
- **Agentes e ferramentas.** O agente trabalha com arquivos do workspace, terminal, navegador integrado, MCPs, plugins, skills e comandos.
- **Autonomia supervisionada.** Escolha no compositor entre execução supervisionada, semiautônoma e totalmente autônoma, com política de permissões, diretórios e tipos de artefato autorizados.
- **Biblioteca.** Gerencie skills, plugins, MCPs, comandos, agentes e modelos de documentos, no escopo do workspace ou global. Skills podem ser importadas de uma pasta ou arquivo ZIP e acumular memória operacional entre execuções.
- **Biblioteca de prompts.** Guarde prompts globais com variáveis, tags, favoritos, busca, contagem de uso, importação e exportação em JSON.
- **Modelos de documentos e apresentações.** Crie e edite modelos visualmente com auxílio de IA e gere documentos com aparência consistente em PDF, HTML e Markdown.
- **Artefatos e visualização.** Visualize PDFs, imagens, Markdown, JSON/XML em árvore e diagramas Mermaid ou GraphViz; exporte respostas e tabelas em diferentes formatos.
- **Navegador integrado.** Abra abas, observe e interaja com páginas, baixe arquivos para o workspace e use guardas de proteção contra ações destrutivas em sistemas institucionais, como o SEI.
- **RAG local do workspace.** Indexe os documentos do workspace em um banco SQLite local, incluindo PDF, DOCX, XLSX, PPTX e ZIPs de exportação do SEI, e mostre as fontes usadas em cada resposta.
- **Execução em lote.** Execute tarefas prolongadas com dependências, validação de artefatos, diário de execução e retomada explícita.
- **Isolamento local.** O pacote para macOS Apple Silicon inclui um modo opcional de sandbox obrigatório com microVM local, ativado explicitamente; consulte a [documentação do sandbox](docs/sandbox-local.md) para requisitos e limitações.

## 📦 Instalação para usuários

As distribuições prontas são publicadas em **[Releases](https://github.com/pf-mg/rocket/releases)**. Para usar o Rocket não é necessário clonar o repositório nem instalar Node.js, pnpm ou Bun.

> [!IMPORTANT]
> Os builds públicos atuais **não têm assinatura de distribuição da Apple nem certificado de publicador no Windows** — o projeto é aberto, sem monetização e sem orçamento para essas assinaturas. Leia as instruções abaixo e a [política de assinatura de código](CODE_SIGNING.md) antes de instalar.

> [!NOTE]
> As versões publicadas aparecem em Releases. Se a lista ainda estiver vazia, o projeto está em preparação da primeira entrega — consulte o [Roadmap](ROADMAP.md). O pacote próprio com validação mais completa é o DMG para macOS Apple Silicon; o build para Windows x64 não inclui o sandbox obrigatório.

### 🍎 macOS Apple Silicon

1. Baixe o arquivo `Rocket-mac-arm64-<versão>.dmg` na página de Releases.
2. Abra o DMG e arraste **Rocket** para a pasta **Aplicativos**.
3. Na primeira abertura, o Gatekeeper pode bloquear com um aviso dizendo que a Apple não pôde verificar o aplicativo. Clique em **OK/Concluído** (não em **Mover para o Lixo**), abra **Ajustes do Sistema → Privacidade e Segurança**, localize o aviso sobre o Rocket em **Segurança** e clique em **Abrir Mesmo Assim**. Autentique com senha ou Touch ID e abra o Rocket novamente. O botão fica disponível por cerca de uma hora após a tentativa de abertura.
4. Abra o Rocket e selecione ou crie um workspace local.

O pacote para Apple Silicon abre na interface padrão do Rocket. O sandbox local obrigatório continua incluído como opção explícita (por exemplo, com `ROCKET_MANDATORY_SANDBOX=1`) e requer suporte a virtualização no Mac. Detalhes de provisionamento, transferência de arquivos e limitações estão em [Sandbox local](docs/sandbox-local.md). Se a máquina bloquear o aplicativo não notarizado ou você preferir não autorizar uma build sem notarização, compile a partir do código-fonte (veja [Desenvolvimento](#-desenvolvimento)) ou consulte a política de TI. **Não** remova o atributo de quarentena nem desative o Gatekeeper.

### 🪟 Windows x64

1. Baixe na página de Releases o instalador **MSI** `Rocket-win-x64-<versão>.msi` (ou o link fixo `Rocket-win-x64.msi`, que aponta sempre para a versão mais recente publicada). O `Rocket-win-x64-<versão>.exe` é o instalador usado pela atualização automática; para instalar manualmente, qualquer um dos dois serve.
2. Execute o instalador (duplo clique no `.msi`). Como ele ainda não tem assinatura de código, o Windows pode exibir **“O Windows protegeu seu PC”** (SmartScreen): clique em **Mais informações → Executar assim mesmo**. O publicador aparece como “Editor desconhecido” até a aprovação no SignPath Foundation.
3. Conclua a instalação e abra o Rocket; selecione ou crie um workspace local.

O build para Windows x64 não inclui o sandbox obrigatório por microVM do macOS. Máquinas institucionais com Defender, AppLocker ou SmartScreen podem bloquear o instalador ou o aplicativo não assinado; nesse caso não contorne a política local — compile a partir do código-fonte ou aguarde uma build assinada. O instalador será assinado pela SignPath Foundation depois da aprovação do projeto; veja [Política de assinatura de código](CODE_SIGNING.md).

### ✅ Conferir integridade

Cada release publica um arquivo `SHA256SUMS.txt`. No macOS, baixe ou copie o arquivo para a mesma pasta do instalador e rode `shasum -a 256 -c SHA256SUMS.txt`. No Windows, compare o valor com `Get-FileHash .\Rocket-win-x64-<versão>.exe -Algorithm SHA256`. Em repositórios públicos, também é possível conferir a procedência com `gh attestation verify <arquivo> --repo pf-mg/rocket`.

### 🐧 Linux e outras plataformas

Ainda não há instalador próprio validado para Linux. É possível executar a aplicação a partir do código-fonte; veja [Desenvolvimento](#-desenvolvimento).

## 🚀 Primeiros passos

1. **Crie um workspace.** Escolha uma pasta local para o projeto ou conjunto de documentos com o qual vai trabalhar.
2. **Configure a inferência.** Use um provedor local, o [Pleiades](https://github.com/pf-mg/pleiades) institucional ou outro endpoint compatível com OpenAI. No caso do [Pleiades](https://github.com/pf-mg/pleiades), informe URL, credencial da aplicação e modelos no painel Pleiades da Biblioteca.
3. **Escolha o modelo e o modo de autonomia.** O modelo é selecionado ao lado da caixa de prompt; o modo de autonomia vale para a sessão corrente.
4. **Converse e produza.** Peça análises, edições de arquivos, pesquisas no navegador, geração de documentos ou automações. Respostas e artefatos podem ser revisados, exportados e salvos no workspace.
5. **Opcionalmente, ative recursos do workspace.** Configure o RAG local, importe skills ou crie modelos de documentos na Biblioteca.

## 🧩 Ecossistema e integrações

O Rocket faz parte de um conjunto de projetos complementares:

```mermaid
flowchart LR
    R["🚀 Rocket<br/>Desktop"] --> P["⚙️ Pleiades<br/>Inferência distribuída"]
    W["💬 Rocket-Web<br/>Chatbot corporativo"] --> P
    R -.-> L["💻 Provedores locais<br/>Ollama, LM Studio etc."]
    P --> M["🖥️ Modelos e GPUs<br/>institucionais"]
    click P "https://github.com/pf-mg/pleiades"
    click W "https://github.com/pf-mg/rocket-web"
```

### ⚙️ [Pleiades](https://github.com/pf-mg/pleiades)

O **[Pleiades](https://github.com/pf-mg/pleiades)** é o projeto separado responsável pelo servidor, pelos nodes e pela infraestrutura de inferência distribuída. O Rocket atua como cliente: identifica o serviço, consulta os modelos disponíveis e envia solicitações de chat. O contrato conhecido usa `/v1/app-version`, `/models` e `/v1/chat/completions`; a versão efetiva deve ser acompanhada junto ao projeto [Pleiades](https://github.com/pf-mg/pleiades).

### 💬 [Rocket-Web](https://github.com/pf-mg/rocket-web)

O **[Rocket-Web](https://github.com/pf-mg/rocket-web)** é uma evolução de uma versão antiga do OpenWebUI (fork) voltada a chatbot corporativo e à configuração de chaves de API pelos usuários. Ele também se integra ao [Pleiades](https://github.com/pf-mg/pleiades) como cliente.

### 🔌 Outros provedores

Além do [Pleiades](https://github.com/pf-mg/pleiades), o Rocket pode usar modelos locais em loopback, como Ollama e LM Studio, e endpoints compatíveis com a API OpenAI. Provedores externos de nuvem são sinalizados na interface e podem ser bloqueados pela política de inferência.

## 🔒 Controle e privacidade

- **Origem da inferência visível.** Modelos locais e institucionais ficam silenciosos; o uso de nuvem externa recebe sinalização própria e pode ser bloqueado em **Biblioteca → Pleiades → Configuração → Política de inferência**.
- **Permissões separadas da autonomia.** A autonomia só responde a pedidos de permissão já autorizados; regras de bloqueio do motor nunca são ampliadas.
- **Dados no workspace e no perfil local.** Conversas, arquivos, configurações e índices RAG permanecem na sua instalação, salvo o que você decidir compartilhar.
- **Guardas do navegador.** Ações consideradas destrutivas em sistemas configurados podem ser bloqueadas nas abas controladas pelo agente.
- **Proxy institucional.** O encaminhamento pelo proxy do sistema pode ser ativado por configuração local; veja [Proxy do sistema](docs/proxy-do-sistema.md).

## 📚 Documentação

| Documento | Conteúdo |
|---|---|
| [Roadmap](ROADMAP.md) | Macroentregas e próximos passos |
| [Changelog](CHANGELOG.md) | Alterações registradas neste repositório |
| [Decisões do projeto](docs/DECISIONS.md) | Decisões de arquitetura e produto |
| [Arquitetura Rocket, Pleiades e Rocket-Web](docs/arquitetura-rocket-pleiades-openwebui.md) | Visão integrada do ecossistema |
| [Execução autônoma e batch](docs/execucao-autonoma.md) | Modos de autonomia, permissões, lotes e diário de execução |
| [Biblioteca de prompts e variáveis](docs/biblioteca-de-prompts.md) | Prompts globais, variáveis, tags e importação/exportação |
| [Modelos de documentos e apresentações](docs/modelos-de-documentos.md) | Especificação e uso dos modelos de documentos |
| [RAG local do workspace](docs/rag-workspace.md) | Indexação local, formatos suportados e fontes |
| [Skill Memory](docs/skill-memory.md) | Memória operacional persistente para skills |
| [Sandbox local](docs/sandbox-local.md) | Requisitos, transferência de arquivos e limitações do sandbox |
| [Proxy do sistema](docs/proxy-do-sistema.md) | Encaminhamento de conexões da engine pelo proxy do sistema |
| [Revisão de restrições de diretórios](docs/revisao-restricoes-diretorios.md) | Análise das restrições de diretórios do ambiente |
| [Ajuda do usuário, tour guiado e site público](docs/ajuda-do-usuario.md) | Central de ajuda offline, primeiro uso guiado, site e feedback |
| [Implantar o Feedback Worker](docs/operacao/feedback-worker.md) | Publicação do Worker de feedback e configuração do envio |
| [Política de assinatura de código](CODE_SIGNING.md) | Assinatura, Gatekeeper, SmartScreen, SignPath e verificação de integridade |

## 🔧 Desenvolvimento

O código preserva nomes internos herdados da base aberta OpenWork, como os pacotes `@openwork/*`, para reduzir alterações em relação ao upstream. A estrutura principal é:

| Caminho | Conteúdo |
|---|---|
| `apps/desktop/` | 🖥️ Shell Electron, empacotamento e integração com o sistema |
| `apps/app/` | 🎨 Interface React do Rocket |
| `apps/server/` | ⚙️ Sidecar OpenWork usado pelo desktop e plugins do motor |
| `packages/` | 📦 Pacotes compartilhados, sandbox, templates, tipos e utilitários |
| `docs/` | 📚 Documentação técnica e decisões |

### 🧰 Requisitos

Use **Node.js 24** (`.nvmrc`), **pnpm 11.4.0** (`packageManager`) e **Bun**. O Bun é necessário porque o build de `apps/server` usa `bun build` para empacotar os plugins do OpenCode.

### ▶️ Preparar e executar

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Os scripts de desenvolvimento funcionam em macOS, Linux e Windows (PowerShell ou cmd).

### ✅ Validar

```sh
pnpm build
pnpm typecheck
pnpm test:core
pnpm --filter @openwork/app exec bun test tests/pleiades-adapter.test.ts
```

Antes de enviar mudanças ao GitHub, rode também:

```sh
pnpm test:checks
pnpm check:neutrality
pnpm check:secrets
```

A lista de termos institucionais fica fora do repositório, em `~/.neutrality/terms.txt` ou no arquivo indicado por `NEUTRALITY_TERMS_FILE`; use `scripts/neutrality-terms.example.txt` como formato. Opcionalmente, ative os hooks locais com `pnpm hooks:install`. Consulte [AGENTS.md](AGENTS.md) para os detalhes e opções `--tree` e `--commit-message`.

O build também compila o helper nativo do desktop. Os testes do adapter não substituem uma prova contra uma instância real do [Pleiades](https://github.com/pf-mg/pleiades).

### 🍎 Empacotar para macOS Apple Silicon

```sh
# DMG + ZIP + latest-mac.yml de teste com assinatura ad hoc (sufixo -teste-local)
pnpm --filter @openwork/desktop run package:rocket:mac --local

# DMG + ZIP + latest-mac.yml de distribuição com assinatura ad hoc (sem notarização)
pnpm --filter @openwork/desktop run package:rocket:mac:unsigned

# DMG + ZIP + latest-mac.yml de distribuição assinados e notarizados
pnpm --filter @openwork/desktop run package:rocket:mac
```

`--unsigned` mantém os nomes de release (`Rocket-mac-arm64-<versão>.dmg` etc.) sem exigir Developer ID; é o artefato usado no fluxo público sem verba de assinatura e não passa pelo Gatekeeper sem o **Abrir Mesmo Assim** descrito em [Instalação](#-instalação-para-usuários). O comando sem sufixo exige uma identidade **Developer ID Application** no chaveiro e `ROCKET_NOTARY_KEYCHAIN_PROFILE` com um perfil válido do `notarytool`. Se houver mais de uma identidade, selecione o hash com `ROCKET_MAC_SIGN_IDENTITY`. Consulte [Sandbox local](docs/sandbox-local.md) para o fluxo completo.

### 🪟 Empacotar para Windows x64

```sh
pnpm --filter @openwork/desktop run package:rocket:win
```

Roda no Windows x64 e gera em `apps/desktop/dist-rocket-win` o instalador MSI `Rocket-win-x64-<versão>.msi` (mais a cópia `Rocket-win-x64.msi` de nome fixo), o instalador NSIS `Rocket-win-x64-<versão>.exe`, o `.blockmap` e o `latest.yml`, ainda sem assinatura Authenticode. O workflow `.github/workflows/release.yml` constrói macOS e Windows em runners públicos hospedados pelo GitHub, gera `SHA256SUMS.txt`, atesta a procedência em repositórios públicos e cria um **rascunho** de Release. A assinatura Windows via SignPath é ativada pelas variáveis descritas em [CODE_SIGNING.md](CODE_SIGNING.md).

### 🔄 Fluxo de trabalho

**Planejar → Executar → Revisar → Entregar → Registrar**

- **Planejar:** macroentregas no `ROADMAP.md`; tarefas detalhadas nas Issues quando criadas.
- **Executar e revisar:** mudanças pequenas, com revisão do código e das provas relevantes.
- **Entregar:** registrar apenas versões efetivamente publicadas em `CHANGELOG.md`.
- **Registrar:** decisões em `docs/DECISIONS.md` e histórico técnico junto ao código.

## 📍 Status e acompanhamento

O Rocket está em desenvolvimento institucional pela UGE/SR/PF/MG. A primeira versão pública (`1.0.0-beta.1`) é um pré-lançamento, e a versão `1.0.0` estável virá depois; acompanhe o [Roadmap](ROADMAP.md), o [Changelog](CHANGELOG.md) e a página de [Releases](https://github.com/pf-mg/rocket/releases).

## 📄 Licença

O projeto preserva a licença da base aberta e as licenças de componentes de terceiros. O Rocket é derivado da parte aberta do OpenWork (Copyright 2026-present Different AI, Inc., licenciada sob MIT); o diretório `ee/` do upstream não faz parte desta distribuição. Consulte [LICENSE](LICENSE), [NOTICE.md](NOTICE.md) (origem e componentes de terceiros), [LICENSES/](LICENSES/) e [REUSE.toml](REUSE.toml).

<div align="center">
<img src="https://capsule-render.vercel.app/api?type=waving&color=0:D4AF37,45:2A2410,100:0B0C0E&height=110&section=footer" alt="" width="100%" />
</div>
