---
up:
  - "[[rocket]]"
---
# Changelog

Registro das mudanças **deste repositório**. Nenhuma versão do Rocket foi publicada a partir daqui. O [histórico](docs/historico/README.md) descreve o harness no backup; as implementações do servidor e dos nodes pertencem ao futuro projeto `pleiades`.

## Não lançado

### Adicionado

- Documentação inicial do harness Rocket adaptada ao estado da migração: painel do projeto, roadmap, decisões e este changelog.
- [Especificação histórica do adapter Rocket](docs/historico/rocket-etapa3.md) e [índice dos deltas relevantes](docs/historico/README.md).
- Código fonte versionado do harness Rocket, incluindo `apps/app/`, `apps/desktop/`, o sidecar OpenWork em `apps/server/`, pacotes compartilhados e scripts de build, a partir do commit `0818b59623d55a110931219603fd3596eff6763e` de `PleiadesRocket-backup`.
- Licenças, manifesto do workspace e lockfile necessários para instalar e compilar o fork.

### Alterado

- Boilerplate substituído por informações do Rocket e pela fronteira de integração com o projeto externo `pleiades`.
- Workspace e comandos de raiz ajustados para os pacotes importados, sem depender de `ee/` nem do avaliador que permaneceu no backup.
- Lockfile recalculado para o novo conjunto de pacotes.

### Corrigido

- Nenhuma correção funcional; a migração preserva o código do backup nos arquivos importados.

<!-- Ao publicar uma versão, mova para ela apenas mudanças presentes e verificadas neste repositório; informe a data ISO 8601 e vincule as Issues e a Release correspondentes. -->
