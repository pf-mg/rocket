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

<!-- captura pendente: macos-01-dmg-arrastar.png — janela do DMG com o ícone Rocket e o atalho Aplicativos, com seta indicando o arrasto -->

## Antes de começar

- Baixe `Rocket-mac-arm64-<versão>.dmg` somente na página oficial de [Releases](https://github.com/pf-mg/rocket/releases).
- Confira o SHA-256 e a procedência conforme [instalação e avisos de segurança](doc:instalar/visao-geral).
- Você vai precisar da senha de administrador do Mac ou do Touch ID para autorizar o aplicativo.

## 1. Abra o DMG e arraste o Rocket para Aplicativos

Dê duplo clique no arquivo DMG baixado. Na janela que abrir, arraste o ícone **Rocket** para a pasta **Aplicativos**. Aguarde a cópia terminar e ejete o DMG.

## 2. Tente abrir e clique em OK, não em Mover para o Lixo

Abra a pasta **Aplicativos** e dê duplo clique em **Rocket**. O macOS vai exibir um aviso com o título parecido com **“O Item Rocket-mac-arm64-… Não Foi Aberto”** e o texto dizendo que a Apple não pôde verificar se o item está livre de malware.

Clique em **OK**. **Não clique em “Mover para o Lixo”.** O aplicativo não foi identificado como malware; ele ainda não foi autorizado pelo Gatekeeper.

> [!CAUTION]
> Nunca clique em **Mover para o Lixo** nesse aviso. O arquivo seria apagado e você teria de baixar o DMG novamente.

<!-- captura pendente: macos-02-aviso-mover-para-lixo.png — diálogo "O Item Rocket-mac-arm64-... Não Foi Aberto"; destacar OK e indicar para não clicar em Mover para o Lixo -->

## 3. Autorize o Rocket em Ajustes do Sistema

Abra o menu Apple → **Ajustes do Sistema** → **Privacidade e Segurança**. Role a página até a seção **Segurança**.

Procure a mensagem **“O app Rocket-mac-arm64-… foi bloqueado para proteger o Mac”** e clique em **Abrir Mesmo Assim**. Autentique com Touch ID ou com a senha do administrador quando o macOS pedir.

> [!NOTE]
> O botão **Abrir Mesmo Assim** fica disponível por cerca de uma hora após a tentativa de abertura. Se ele não aparecer, abra o Rocket em Aplicativos novamente e volte a esta tela.

<!-- captura pendente: macos-03-ajustes-privacidade-seguranca.png — janela completa de Ajustes do Sistema > Privacidade e Segurança > Segurança, com o aviso do Rocket e o botão Abrir Mesmo Assim -->
<!-- captura pendente: macos-04-abrir-mesmo-assim-detalhe.png — recorte ampliado da linha "O app Rocket... foi bloqueado para proteger o Mac" com o botão Abrir Mesmo Assim -->

Não altere a opção **Permitir aplicativos de** para aceitar aplicativos de qualquer lugar. O botão **Abrir Mesmo Assim** já libera o Rocket sem desativar o Gatekeeper.

## 4. Confirme e abra o Rocket

Se o macOS pedir confirmação, escolha **Abrir Mesmo Assim** ou **Abrir**. O Rocket deve abrir na tela inicial, onde você escolhe ou cria um workspace.

<!-- captura pendente: macos-05-autenticacao.png (opcional) — prompt de Touch ID ou senha do macOS após clicar em Abrir Mesmo Assim -->
<!-- captura pendente: macos-06-app-aberto.png — primeira janela do Rocket aberta, com a escolha de workspace -->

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
