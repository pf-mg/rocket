---
title: Instalação e avisos de segurança
description: Por que o macOS e o Windows avisam que o Rocket não é verificado e como instalar com segurança.
order: 1
tags: instalação, segurança, macOS, Windows, Gatekeeper, SmartScreen, assinatura, integridade
---
# Instalação e avisos de segurança

Os instaladores públicos do Rocket ainda não são assinados. Por isso, ao abrir o arquivo baixado, o macOS ou o Windows podem exibir avisos parecidos com os de aplicativos desconhecidos.

> [!IMPORTANT]
> Os instaladores públicos do Rocket ainda não são assinados. O Rocket é um projeto aberto, sem monetização e sem orçamento para custear as assinaturas pagas da Apple e da Microsoft. Por isso o macOS e o Windows exibem avisos genéricos de segurança. Esses avisos não indicam que o Rocket foi identificado como malware: eles aparecem porque o sistema não consegue confirmar a identidade do publicador. Baixe somente da página oficial de Releases e confira o SHA-256 antes de abrir.

No Windows, o projeto pretende usar a assinatura gratuita da [SignPath Foundation](https://signpath.org) quando a aprovação for concluída. No macOS, a notarização depende de uma conta paga do Apple Developer Program. Até lá, os avisos continuam aparecendo. Consulte a [política de assinatura de código](https://github.com/pf-mg/rocket/blob/main/CODE_SIGNING.md) do repositório.

## Escolha o seu sistema

- [Instalar no macOS](doc:instalar/macos) — macOS Apple Silicon (chips M1 ou posteriores).
- [Instalar no Windows](doc:instalar/windows) — Windows x64.
- Ainda não há instalador validado para Linux. É possível executar o Rocket a partir do código-fonte, conforme o README do repositório.

## Antes de abrir, confira

1. Baixei o arquivo diretamente da página oficial de [Releases](https://github.com/pf-mg/rocket/releases)?
2. O nome do arquivo corresponde à versão publicada: `Rocket-mac-arm64-<versão>.dmg`, `Rocket-win-x64-<versão>.msi` ou `Rocket-win-x64-<versão>.exe`?
3. O SHA-256 do arquivo confere com o `SHA256SUMS.txt` da mesma release?
4. Se tiver o GitHub CLI instalado, `gh attestation verify <arquivo> --repo pf-mg/rocket` confirma a procedência do build?
5. O aviso do sistema cita exatamente o Rocket e fui eu quem abriu o instalador?

## Conferir a integridade

Cada release publica um arquivo `SHA256SUMS.txt`. Baixe-o junto com o instalador.

No macOS, compare o hash do DMG com a linha correspondente no arquivo:

```sh
shasum -a 256 Rocket-mac-arm64-<versão>.dmg
```

No Windows, no PowerShell:

```powershell
Get-FileHash .\Rocket-win-x64-<versão>.msi -Algorithm SHA256
```

Os dois valores devem ser idênticos. Se forem diferentes, apague o arquivo e baixe novamente da página oficial.

Se você usa o GitHub CLI, também é possível conferir a atestação de procedência:

```sh
gh attestation verify <arquivo> --repo pf-mg/rocket
```

## O que não fazer

> [!WARNING]
> Não desative o Gatekeeper, o SmartScreen ou o Microsoft Defender de forma permanente. Não remova o atributo de quarentena do macOS com `xattr -dr com.apple.quarantine`. Em computadores gerenciados por MDM, AppLocker ou política institucional, não contorne a política local: consulte a equipe de TI.

O botão **Abrir Mesmo Assim** do macOS e o botão **Executar assim mesmo** do Windows servem para autorizar **este aplicativo específico**, uma única vez. Eles não exigem enfraquecer a proteção do sistema para outros arquivos.

## Se preferir não autorizar um aplicativo sem assinatura

A decisão é sua. Se o seu ambiente exigir apenas software assinado, as alternativas são:

- compilar o Rocket a partir do código-fonte, seguindo o README do repositório;
- aguardar uma versão assinada;
- consultar a política de TI da sua instituição.

## Próximos passos

Escolha o guia do seu sistema:

- [Instalar no macOS](doc:instalar/macos)
- [Instalar no Windows](doc:instalar/windows)

Depois de abrir o Rocket, siga para [sua primeira tarefa](doc:comecar/primeira-tarefa).
