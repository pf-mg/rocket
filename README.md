---
up:
  - "[[UGE_SR_PF_MG]]"
---
# Rocket

> Harness desktop institucional em Electron e Node.js, derivado do OpenWork e preparado para integrar o projeto externo Pleiades de inferência distribuída.

Este repositório contém o código do **harness Rocket** copiado do `PleiadesRocket-backup` no commit `0818b59623d55a110931219603fd3596eff6763e`. O servidor e os nodes de inferência pertencem ao projeto separado `pleiades` e não foram copiados. A [documentação histórica](docs/historico/README.md) continua disponível para rastrear os deltas do fork.

## Situação

| Informação | Valor |
|---|---|
| Status | Código fonte importado; build e testes principais verificados |
| Versão atual neste repositório | Nenhuma versão publicada |
| Próxima entrega | `v0.1` — revisão do recorte e validação de integração |
| Previsão | A definir |
| Responsável | UGE/SR/PF/MG |
| Última atualização | 2026-09-24 |

## Progresso

| Entrega | Situação | Referência |
|---|---|---|
| Adaptar a documentação do Rocket | ● Concluído | [Histórico do Rocket](docs/historico/README.md) |
| Importar o código do harness e as dependências de build | ● Concluído | [Roadmap](ROADMAP.md) |
| Reproduzir build, typecheck e testes principais | ● Concluído | [Comandos abaixo](#desenvolvimento-local) |
| Validar o cliente Rocket contra o Pleiades externo | ○ Não iniciado | [Roadmap](ROADMAP.md) |

**Legenda:** ○ Não iniciado · ◐ Em andamento · ● Concluído · ! Bloqueado

## Escopo do Rocket

- Aplicativo e harness desktop derivados da parte aberta do OpenWork: sessões, ferramentas e interação do usuário com agentes.
- Identidade visual Rocket, interface em pt-BR e configuração de destinos de inferência locais ou institucionais.
- Cliente e painel de integração com **Pleiades**, serviço externo de inferência distribuída. No backup, o adapter do Rocket foi alinhado ao contrato real; o aceite visual do painel ainda constava como pendente.

O projeto `pleiades`, ainda a ser criado, será responsável pelo servidor, nodes, autenticação do serviço, catálogo e execução distribuída. O `apps/server/` deste fork é o **sidecar OpenWork usado pelo desktop**, não o Pleiades Server. Este repositório mantém apenas o que o **cliente Rocket** precisa para se integrar ao serviço externo.

O código importado preserva os nomes internos do fork OpenWork para reduzir alterações na base. Nenhuma versão do Rocket foi publicada a partir deste repositório.

## Integração externa com Pleiades

O cliente Rocket identifica o serviço por `/v1/app-version`, consulta os modelos disponíveis em `/models` e envia solicitações a `/v1/chat/completions`. URL, credencial da aplicação e modelos são configurados no lado Rocket. Os 19 testes do adapter passaram após a importação. O contrato e sua versão ainda deverão ser confirmados com o projeto `pleiades`; [a especificação histórica](docs/historico/rocket-etapa3.md) é a referência inicial.

## Desenvolvimento local

Use Node.js 24, pnpm 11.4.0 e Bun, conforme `.nvmrc` e `package.json`. O Bun é necessário porque o build do `apps/server` usa `bun build` para empacotar os plugins do OpenCode.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Os scripts de desenvolvimento funcionam em macOS, Linux e Windows (PowerShell ou cmd).

Para validar a base importada:

```sh
pnpm build
pnpm typecheck
pnpm test:core
pnpm --filter @openwork/app exec bun test tests/pleiades-adapter.test.ts
```

Esses comandos passaram em 2026-09-24 no macOS. O build também compila o helper nativo do desktop; os testes do adapter não substituem uma prova contra uma instalação real do Pleiades.

## Em andamento

- Revisão do recorte importado e planejamento da validação com o projeto externo `pleiades`.

## Próximos passos

1. Revisar os pacotes e scripts herdados do OpenWork que não participam da distribuição desktop e definir seu destino.
2. Alinhar a versão do contrato com o futuro projeto `pleiades` e testar uma instância externa.
3. Concluir o aceite visual do painel Pleiades e preparar a primeira entrega do Rocket.

## Riscos e bloqueios

| Item | Impacto | Ação |
|---|---|---|
| Pacotes e scripts herdados do fork ainda incluem superfícies OpenWork fora do fluxo desktop | A distribuição final pode exigir recorte adicional | Revisar antes da primeira release |
| Dependência e licença de componentes upstream | Pode afetar a distribuição | Conferir licenças e avisos da versão importada |
| Projeto `pleiades` ainda não criado e aceite visual do painel pendente | Integração final depende do serviço externo e de validação de interface | Definir contrato entre projetos e repetir o aceite no build migrado |

## Onde acompanhar

- [Direção e macroentregas](ROADMAP.md)
- [Entregas deste repositório](CHANGELOG.md)
- [Decisões do projeto](docs/DECISIONS.md)
- [Memória operacional de skills](docs/skill-memory.md)
- [Execução autônoma e batch](docs/execucao-autonoma.md)
- [Biblioteca de prompts e variáveis](docs/biblioteca-de-prompts.md)
- [Especificação de modelos de documentos e apresentações](docs/modelos-de-documentos.md)
- [RAG local do workspace](docs/rag-workspace.md)
- [Histórico do Rocket no repositório antigo](docs/historico/README.md)

Issues, board e milestones serão vinculados aqui quando estiverem definidos no novo projeto.

## Fluxo de trabalho

**Planejar → Executar → Revisar → Entregar → Registrar**

- **Planejar:** macroentregas no `ROADMAP.md`; tarefas detalhadas nas Issues quando criadas.
- **Executar e revisar:** mudanças pequenas, com revisão do código e das provas relevantes.
- **Entregar:** registrar apenas versões efetivamente publicadas em `CHANGELOG.md`.
- **Registrar:** decisões em `docs/DECISIONS.md` e histórico técnico junto ao código migrado.
