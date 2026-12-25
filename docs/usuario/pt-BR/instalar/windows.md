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

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-01-smartscreen.webp" alt="Tela azul do Windows dizendo que o Windows protegeu o computador e que o Microsoft Defender SmartScreen impediu o aplicativo não reconhecido, com o link Mais informações" loading="lazy" decoding="async" width="538" height="509">
  <figcaption>Na tela do SmartScreen, clique em <strong>Mais informações</strong>.</figcaption>
</figure>

## Antes de começar

- Baixe na página oficial de [Releases](https://github.com/pf-mg/rocket/releases) o instalador **MSI** `Rocket-win-x64-<versão>.msi` ou o link fixo `Rocket-win-x64.msi`.
- O arquivo `Rocket-win-x64-<versão>.exe` é o instalador usado pela atualização automática; para instalar manualmente, qualquer um dos dois funciona e segue o mesmo aviso do SmartScreen. O MSI é o caminho recomendado.
- Confira o SHA-256 e a procedência conforme [instalação e avisos de segurança](doc:instalar/visao-geral).
- Em computadores da instituição com Defender, AppLocker ou SmartScreen gerenciados, consulte a equipe de TI antes de instalar.

## 1. Execute o instalador

Dê duplo clique no arquivo `.msi` baixado. Como o arquivo veio da internet, o Windows pode exibir uma tela azul do Microsoft Defender SmartScreen dizendo que o aplicativo não é reconhecido.

## 2. Clique em Mais informações

Na tela **“O Windows protegeu seu PC”**, clique em **Mais informações**. Não feche a janela nem desative o SmartScreen.

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-02-smartscreen-detalhes.webp" alt="SmartScreen expandido mostrando o instalador Rocket-win-x64, fornecedor desconhecido e o botão Executar assim mesmo" loading="lazy" decoding="async" width="542" height="506">
  <figcaption>Depois de clicar em <strong>Mais informações</strong>, clique em <strong>Executar assim mesmo</strong>.</figcaption>
</figure>

> [!CAUTION]
> **Editor desconhecido** é o resultado esperado para um instalador sem assinatura de código. Só clique em **Executar assim mesmo** se o arquivo veio da página oficial de Releases e o SHA-256 conferiu.

## 3. Confirme Executar assim mesmo

Depois de clicar em **Mais informações**, o Windows mostra o nome do aplicativo e o publicador **Editor desconhecido**. Clique em **Executar assim mesmo**.

## 4. Autorize e conclua a instalação

Se aparecer o **Controle de Conta de Usuário** (UAC) perguntando se o aplicativo pode fazer alterações no dispositivo, confirme que o nome é Rocket e clique em **Sim**. Depois, siga as telas do instalador até concluir.

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-03-setup-wizard-passo1.webp" alt="Primeira tela do assistente de instalação do Rocket no Windows, com o botão Next" loading="lazy" decoding="async" width="505" height="389">
  <figcaption>Assistente de instalação do Rocket no Windows.</figcaption>
</figure>

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-04-setup-wizard-passo3.webp" alt="Tela do assistente de instalação do Rocket pronta para instalar, com o botão Install" loading="lazy" decoding="async" width="501" height="388">
  <figcaption>Confira as opções e clique em <strong>Install</strong> para iniciar a instalação.</figcaption>
</figure>

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/windows-05-instalador-concluido.webp" alt="Tela final do assistente de instalação do Rocket no Windows, com o botão Finish" loading="lazy" decoding="async" width="503" height="394">
  <figcaption>Conclua o assistente clicando em <strong>Finish</strong>.</figcaption>
</figure>

## 5. Abra o Rocket

Abra o Rocket pelo menu Iniciar. Na primeira execução, o Rocket mostra a tela **Boas-vindas ao Rocket**, que explica o que é um workspace e oferece **Escolher uma pasta para começar** (ou **Ver tutoriais**). Depois de escolher a pasta, confira o nome do workspace e clique em **Criar Workspace**. A janela principal abre com a barra lateral de workspaces e sessões, a conversa e o painel de arquivos.

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/windows-06-boas-vindas.webp" alt="Tela de boas-vindas do Rocket no Windows explicando o que é um workspace, com o botão Escolher uma pasta para começar e o link Ver tutoriais" loading="lazy" decoding="async" width="1176" height="819">
  <figcaption>Na primeira abertura, escolha uma pasta para começar ou veja os tutoriais.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/instalacao/windows-07-app-workspace.webp" alt="Tela principal do Rocket no Windows com um workspace aberto, barra lateral de workspaces e sessões, caixa de mensagem e seletor de modo de execução" loading="lazy" decoding="async" width="1181" height="824">
  <figcaption>Tela principal do Rocket no Windows com o workspace aberto.</figcaption>
</figure>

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
