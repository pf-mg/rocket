---
title: Instalar no Windows
description: Como executar o instalador do Rocket no Windows x64 quando o SmartScreen avisa que o aplicativo não é reconhecido.
order: 3
tags: instalação, Windows, SmartScreen, Defender, MSI, Executar assim mesmo
---
# Instalar no Windows

> [!NOTE]
> O instalador público atual é para **Windows x64**.

Como os instaladores do Rocket ainda não têm assinatura de código, o Windows pode exibir o aviso **“O Windows protegeu seu PC”** (SmartScreen) e mostrar o publicador como **Editor desconhecido**. O fluxo abaixo autoriza somente o Rocket, sem desativar o SmartScreen ou o Defender.

<!-- captura pendente: windows-01-smartscreen.png — tela azul "O Windows protegeu seu PC" com o botão Mais informações destacado -->

## Antes de começar

- Baixe na página oficial de [Releases](https://github.com/pf-mg/rocket/releases) o instalador **MSI** `Rocket-win-x64-<versão>.msi` ou o link fixo `Rocket-win-x64.msi`.
- O arquivo `Rocket-win-x64-<versão>.exe` é o instalador usado pela atualização automática; para instalar manualmente, qualquer um dos dois funciona e segue o mesmo aviso do SmartScreen. O MSI é o caminho recomendado.
- Confira o SHA-256 e a procedência conforme [instalação e avisos de segurança](doc:instalar/visao-geral).
- Em computadores da instituição com Defender, AppLocker ou SmartScreen gerenciados, consulte a equipe de TI antes de instalar.

## 1. Execute o instalador

Dê duplo clique no arquivo `.msi` baixado. Como o arquivo veio da internet, o Windows pode exibir uma tela azul do Microsoft Defender SmartScreen dizendo que o aplicativo não é reconhecido.

## 2. Clique em Mais informações

Na tela **“O Windows protegeu seu PC”**, clique em **Mais informações**. Não feche a janela nem desative o SmartScreen.

<!-- captura pendente: windows-02-smartscreen-detalhes.png — SmartScreen expandido mostrando Aplicativo Rocket-win-x64-..., Publicador: Editor desconhecido e o botão Executar assim mesmo destacado -->

> [!CAUTION]
> **Editor desconhecido** é o resultado esperado para um instalador sem assinatura de código. Só clique em **Executar assim mesmo** se o arquivo veio da página oficial de Releases e o SHA-256 conferiu.

## 3. Confirme Executar assim mesmo

Depois de clicar em **Mais informações**, o Windows mostra o nome do aplicativo e o publicador **Editor desconhecido**. Clique em **Executar assim mesmo**.

## 4. Autorize e conclua a instalação

Se aparecer o **Controle de Conta de Usuário** (UAC) perguntando se o aplicativo pode fazer alterações no dispositivo, confirme que o nome é Rocket e clique em **Sim**. Depois, siga as telas do instalador até concluir.

<!-- captura pendente: windows-03-uac.png — prompt do Controle de Conta de Usuário com o nome Rocket e o botão Sim destacado -->
<!-- captura pendente: windows-04-instalador.png (opcional) — tela final do instalador MSI com a conclusão da instalação -->

## 5. Abra o Rocket

Abra o Rocket pelo menu Iniciar. Na primeira execução, o Rocket mostra a tela **Boas-vindas ao Rocket**, que explica o que é um workspace e oferece **Escolher uma pasta para começar** (ou **Ver tutoriais**). Depois de escolher a pasta, a janela principal abre com a barra lateral de workspaces e sessões, a conversa e o painel de arquivos.

<!-- captura pendente: windows-05-boas-vindas.png — tela "Boas-vindas ao Rocket" com explicação do workspace, botão Escolher uma pasta para começar e link Ver tutoriais -->
<!-- captura pendente: windows-06-app-workspace.png — tela principal do Rocket em uso, com workspace aberto, barra lateral de workspaces e sessões, conversa e painel de arquivos -->

## Em computadores gerenciados

Máquinas institucionais com Defender, AppLocker, política de grupo ou SmartScreen podem bloquear o instalador ou o aplicativo não assinado. Nesse caso, não contorne a política local: consulte a equipe de TI, compile o Rocket a partir do código-fonte ou aguarde uma versão assinada.

O instalador será assinado pela [SignPath Foundation](https://signpath.org) depois que o projeto for aprovado. Enquanto isso, o publicador aparece como **Editor desconhecido**. Veja a [política de assinatura de código](https://github.com/pf-mg/rocket/blob/main/CODE_SIGNING.md).

## Verificar o instalador (opcional)

No PowerShell, confira o hash do MSI com o `SHA256SUMS.txt` da release:

```powershell
Get-FileHash .\Rocket-win-x64-<versão>.msi -Algorithm SHA256
```

Se tiver o GitHub CLI:

```powershell
gh attestation verify .\Rocket-win-x64-<versão>.msi --repo pf-mg/rocket
```

## Próximos passos

- [Sua primeira tarefa](doc:comecar/primeira-tarefa)
- [Instalação e avisos de segurança](doc:instalar/visao-geral)
- [Problemas comuns](doc:problemas/comuns)
