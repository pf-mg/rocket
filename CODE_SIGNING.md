# Política de assinatura de código do Rocket

O Rocket é um projeto aberto, sem monetização e sem programa de contas. Esta
política descreve exatamente o que é assinado em cada plataforma, o que ainda
não é, e como conferir a origem dos arquivos publicados em
[Releases](https://github.com/pf-mg/rocket/releases).

## macOS Apple Silicon

A distribuição pública de macOS é **assinada ad hoc e não é notarizada** pela
Apple. O projeto não mantém uma conta paga do Apple Developer Program para
emitir certificado **Developer ID Application** nem enviar builds ao
`notarytool`. Os DMGs, ZIPs e o `latest-mac.yml` são gerados pelo workflow
público `.github/workflows/release.yml` a partir de uma tag `vX.Y.Z`.

Consequências para quem instala:

- O macOS pode exibir um aviso de que não foi possível verificar o aplicativo.
  O fluxo oficial é **Ajustes do Sistema → Privacidade e Segurança → Abrir
  Mesmo Assim**, após a primeira tentativa de abertura.
- O projeto **não** orienta remover o atributo de quarentena
  (`xattr -dr com.apple.quarantine`) nem desativar o Gatekeeper.
- Máquinas gerenciadas por MDM ou política institucional podem bloquear a
  execução de aplicativos não notarizados. Nesse caso, use o build a partir do
  código-fonte ou a política da instituição.
- O atualizador do aplicativo pode baixar o ZIP mais recente pelo
  `latest-mac.yml`; como a assinatura é ad hoc, a atualização continua sujeita
  às mesmas regras do macOS.

Se o projeto passar a ter uma identidade **Developer ID Application** por
doação ou vínculo institucional elegível, os mesmo comandos de empacotamento
podem gerar um DMG assinado e notarizado; até lá, os artefatos públicos são
identificados como não notarizados.

## Windows x64

Enquanto o projeto não tiver um certificado de assinatura de código, o
instalador NSIS publicado é **não assinado**. Depois da aprovação no
[SignPath Foundation](https://signpath.org), o instalador passa a ser assinado
no próprio workflow público do GitHub Actions com um certificado emitido em
nome da SignPath Foundation, que aparece como publicadora para o Windows.

O fluxo de release está preparado em `.github/workflows/release.yml`:

- variáveis de repositório: `SIGNPATH_ENABLED=true`,
  `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`,
  `SIGNPATH_SIGNING_POLICY_SLUG` (padrão `release-signing`) e
  `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` (padrão `windows-installer`);
- segredo de Actions: `SIGNPATH_API_TOKEN` (token de um usuário submissão/CI,
  sem permissão de administração);
- a configuração de artefato do SignPath deve aceitar o ZIP criado pelo
  `actions/upload-artifact` e assinar o instalador NSIS `Rocket-win-x64-*.exe`
  com Authenticode;
- com `SIGNPATH_ENABLED` ausente ou diferente de `true`, os passos do SignPath
  são ignorados e o workflow publica o instalador sem assinatura;
- antes de assinar, o workflow verifica `Get-AuthenticodeSignature` e recusa a
  release se o status não for `Valid`;
- depois da assinatura, `latest.yml` e o `.blockmap` são recalculados para
  refletir o arquivo assinado.

Requisitos conhecidos do SignPath Foundation para projetos open source: o
repositório precisa ser público, usar licença aprovada pela OSI sem licença
comercial dupla em qualquer componente, estar ativo e já ter releases, manter
uma política de assinatura pública (este documento), exigir MFA dos
mantenedores e aprovar manualmente cada pedido de assinatura. O certificado
fica em HSM sob controle da SignPath Foundation; builds locais não são
assinados.

O instalador assinado inicialmente é o próprio NSIS. Executáveis internos do
aplicativo, o desinstalador e componentes de terceiros embarcados não são
assinados por essa etapa; se a Fundação exigir a assinatura em duas fases
(aplicativo antes do instalador), o workflow deverá ser estendido e este
documento atualizado.

## Verificação pelos usuários

- Checksums: cada release publica `SHA256SUMS.txt`. No macOS,
  `shasum -a 256 -c SHA256SUMS.txt`; no Windows, compare com
  `Get-FileHash -Algorithm SHA256 <arquivo>`.
- Procedência: em repositórios públicos, os artefatos do workflow recebem
  atestação do GitHub (`actions/attest-build-provenance`). Verifique com
  `gh attestation verify <arquivo> --repo pf-mg/rocket`.
- Windows: `Get-AuthenticodeSignature <arquivo>` deve mostrar `Valid` quando a
  release for assinada pela SignPath Foundation.
- macOS: `codesign --verify --deep --strict /Applications/Rocket.app` verifica
  a integridade da assinatura ad hoc; não substitui a notarização da Apple.

Problemas de segurança podem ser relatados em um security advisory privado do
repositório no GitHub.

## English summary

Rocket's public macOS builds are ad hoc signed and **not notarized** by Apple;
there is no paid Apple Developer Program membership. Users must approve the
app in System Settings → Privacy & Security → Open Anyway, and the project
never tells users to strip quarantine attributes or disable Gatekeeper.

Windows x64 NSIS installers are currently **unsigned**. After SignPath
Foundation approval, a public GitHub Actions workflow signs the installer as
SignPath Foundation; repository variables and the `SIGNPATH_API_TOKEN` secret
enable that path, and the workflow verifies Authenticode before publishing. No
signing key is stored in the repository or in GitHub secrets. Each release
ships `SHA256SUMS.txt`; public artifacts also receive GitHub build provenance
attestations when the repository is public. See the Portuguese sections above
for exact verification commands and setup details.
