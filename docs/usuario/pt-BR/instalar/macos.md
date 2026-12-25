---
title: Instalar no macOS
description: Como abrir o DMG do Rocket no macOS Apple Silicon quando o Gatekeeper avisa que o aplicativo não pôde ser verificado.
order: 2
tags: instalação, macOS, Apple Silicon, Gatekeeper, DMG, Abrir Mesmo Assim
---
# Instalar no macOS

> [!NOTE]
> O instalador público atual é para **macOS Apple Silicon** (chips M1 ou posteriores). Em Macs com processador Intel, compile o Rocket a partir do código-fonte ou use uma máquina Apple Silicon.

O macOS bloqueia aplicativos baixados da internet que não tenham sido assinados e notarizados pela Apple. Como os builds públicos do Rocket ainda não têm essa assinatura, o sistema mostra um aviso na primeira tentativa de abertura. O fluxo abaixo autoriza somente o Rocket, sem desativar o Gatekeeper.

## Antes de começar

- Baixe `Rocket-mac-arm64-<versão>.dmg` somente na página oficial de [Releases](https://github.com/pf-mg/rocket/releases).
- Confira o SHA-256 e a procedência conforme [instalação e avisos de segurança](doc:instalar/visao-geral).
- Você vai precisar da senha de administrador do Mac ou do Touch ID para autorizar o aplicativo.

## 1. Abra o DMG e arraste o Rocket para Aplicativos

Dê duplo clique no arquivo DMG baixado. Na janela que abrir, arraste o ícone **Rocket** para a pasta **Aplicativos**. Aguarde a cópia terminar e ejete o DMG.

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/macos-01-dmg-arrastar.webp" alt="Janela do DMG do Rocket com uma seta indicando arrastar o ícone Rocket para a pasta Aplicativos" loading="lazy" decoding="async" width="540" height="300">
  <figcaption>Arraste o Rocket para a pasta Aplicativos.</figcaption>
</figure>

## 2. Tente abrir e clique em OK, não em Mover para o Lixo

Abra a pasta **Aplicativos** e dê duplo clique em **Rocket**. O macOS vai exibir um aviso com o título parecido com **“O Item Rocket-mac-arm64-… Não Foi Aberto”** e o texto dizendo que a Apple não pôde verificar se o item está livre de malware.

Clique em **OK**. **Não clique em “Mover para o Lixo”.** O aplicativo não foi identificado como malware; ele ainda não foi autorizado pelo Gatekeeper.

> [!CAUTION]
> Nunca clique em **Mover para o Lixo** nesse aviso. O arquivo seria apagado e você teria de baixar o DMG novamente.

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/macos-02-aviso-mover-para-lixo.webp" alt="Aviso do macOS dizendo que o item Rocket não foi aberto, com os botões Mover para o Lixo e OK" loading="lazy" decoding="async" width="632" height="684">
  <figcaption>No aviso do Gatekeeper, clique em <strong>OK</strong> — não em <strong>Mover para o Lixo</strong>.</figcaption>
</figure>

## 3. Autorize o Rocket em Ajustes do Sistema

Abra o menu Apple → **Ajustes do Sistema** → **Privacidade e Segurança**. Role a página até a seção **Segurança**.

Procure a mensagem **“O app Rocket-mac-arm64-… foi bloqueado para proteger o Mac”** e clique em **Abrir Mesmo Assim**. Autentique com Touch ID ou com a senha do administrador quando o macOS pedir.

> [!NOTE]
> O botão **Abrir Mesmo Assim** fica disponível por cerca de uma hora após a tentativa de abertura. Se ele não aparecer, abra o Rocket em Aplicativos novamente e volte a esta tela.

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/macos-03-ajustes-privacidade-seguranca.webp" alt="Ajustes do Sistema do macOS em Privacidade e Segurança com o aviso de que o Rocket foi bloqueado para proteger o Mac e o botão Abrir Mesmo Assim" loading="lazy" decoding="async" width="1600" height="1395">
  <figcaption>Na seção <strong>Segurança</strong>, localize o aviso do Rocket e o botão <strong>Abrir Mesmo Assim</strong>.</figcaption>
</figure>

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/macos-04-abrir-mesmo-assim-detalhe.webp" alt="Detalhe da seção Segurança com a mensagem de que o app Rocket foi bloqueado e o botão Abrir Mesmo Assim" loading="lazy" decoding="async" width="1080" height="378">
  <figcaption>Detalhe do aviso do Rocket com o botão <strong>Abrir Mesmo Assim</strong>.</figcaption>
</figure>

Não altere a opção **Permitir aplicativos de** para aceitar aplicativos de qualquer lugar. O botão **Abrir Mesmo Assim** já libera o Rocket sem desativar o Gatekeeper.

## 4. Confirme e abra o Rocket

Se o macOS pedir confirmação, escolha **Abrir Mesmo Assim** ou **Abrir**.

Na primeira abertura, o Rocket mostra a tela **Boas-vindas ao Rocket**, que explica o que é um workspace e oferece **Escolher uma pasta para começar** (ou **Ver tutoriais**). Depois de escolher a pasta, confira o nome do workspace e clique em **Criar Workspace**. A janela principal abre com a barra lateral de workspaces e sessões, a conversa e o painel de arquivos.

<figure class="doc-figure doc-figure-compact">
  <img src="../../imagens/instalacao/macos-05-autenticacao.webp" alt="Diálogo do macOS pedindo Touch ID ou senha de administrador para permitir que o Rocket seja aberto" loading="lazy" decoding="async" width="630" height="630">
  <figcaption>Autentique com Touch ID ou com a senha de um administrador quando o macOS pedir.</figcaption>
</figure>

<figure class="doc-figure doc-figure-medium">
  <img src="../../imagens/instalacao/macos-06-boas-vindas.webp" alt="Tela de boas-vindas do Rocket explicando o que é um workspace, com o botão Escolher uma pasta para começar e o link Ver tutoriais" loading="lazy" decoding="async" width="1180" height="820">
  <figcaption>Na primeira abertura, escolha uma pasta para começar ou veja os tutoriais.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/app/nova-sessao-workspace.webp" alt="Tela principal do Rocket com um workspace aberto, barra lateral de workspaces e sessões, caixa de mensagem e seletor de modo de execução" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Tela principal do Rocket com o workspace aberto e a caixa de mensagem pronta para o primeiro pedido.</figcaption>
</figure>

## Se algo der errado

- **O aviso não mostra o Rocket:** feche o diálogo e apague o arquivo. Baixe novamente apenas da página oficial de Releases e confira o SHA-256.
- **O macOS diz que o aplicativo está danificado:** apague o arquivo, baixe novamente e confira o SHA-256. Não use comandos para remover a quarentena.
- **O botão Abrir Mesmo Assim não aparece:** tente abrir o Rocket novamente em Aplicativos e volte para Ajustes do Sistema → Privacidade e Segurança.
- **O Mac é gerenciado pela instituição:** políticas de MDM podem bloquear aplicativos não notarizados. Consulte a equipe de TI; não contorne a política local.

## Verificar a assinatura ad hoc (opcional)

O DMG público tem assinatura ad hoc, que confere integridade ao pacote, mas não substitui a notarização da Apple. Para conferir pelo Terminal:

```sh
codesign --verify --deep --strict /Applications/Rocket.app
```

Se o comando terminar sem mensagens de erro, o pacote está íntegro. O aviso do Gatekeeper continuará aparecendo até o projeto obter uma assinatura Developer ID e notarização.

## Próximos passos

- [Sua primeira tarefa](doc:comecar/primeira-tarefa)
- [Instalação e avisos de segurança](doc:instalar/visao-geral)
- [Problemas comuns](doc:problemas/comuns)
