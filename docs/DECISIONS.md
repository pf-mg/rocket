---
up:
  - "[[rocket]]"
---
# Decisões do Rocket

Este registro contém apenas decisões que afetam o **harness Rocket**. O projeto externo `pleiades` será responsável pela implementação e pelas decisões internas do servidor e dos nodes de inferência distribuída. As decisões anteriores à divisão são históricas e deverão ser conferidas no código importado.

## Índice

| Data | Decisão | Status |
|---|---|---|
| 2026-09-04 | [DEC-001 — Delta pequeno sobre a base aberta](#dec-001) | Herdada; revalidar na migração |
| 2026-09-04 | [DEC-002 — Perfil institucional do Rocket](#dec-002) | Herdada; revalidar na migração |
| 2026-09-06 | [DEC-003 — Cliente Rocket usa o contrato Pleiades](#dec-003) | Importada; integração externa pendente |
| 2026-09-24 | [DEC-004 — Separar Rocket e Pleiades](#dec-004) | Adotada |
| 2026-09-24 | [DEC-005 — Documentar somente o Rocket aqui](#dec-005) | Adotada |
| 2026-12-03 | [DEC-006 — Escopo global opcional na Biblioteca](#dec-006) | Adotada |

---

## DEC-001

**Manter pequeno o delta do Rocket sobre a base aberta**

- **Data:** 2026-09-04
- **Status:** diretriz herdada do plano PleiadesRocket; revalidar no código migrado
- **Responsáveis:** não informados na fonte
- **Referência:** diagnóstico e estratégia v3 em `PleiadesRocket-backup/docs/pleiades-spec/`

### Contexto

O Rocket foi planejado sobre a parte aberta do OpenWork, que evolui rapidamente. Alterações espalhadas dificultam a atualização da base.

### Decisão

Isolar branding, tradução pt-BR e adaptações institucionais; preferir mecanismos de configuração e extensão existentes. Preservar a proveniência dos deltas e evitar reescrever o core sem necessidade.

### Motivo

Reduzir conflitos e permitir revalidar cada alteração durante a migração.

### Impactos

- Inventariar os deltas do **harness** antes de importá-los.
- Conferir licenças, avisos, baseline e compatibilidade da versão efetiva do código.

## DEC-002

**Perfil institucional do Rocket**

- **Data:** 2026-09-04
- **Status:** diretriz herdada; revalidar no código migrado
- **Responsáveis:** não informados na fonte
- **Referência:** diagnóstico e estratégia v3 e [índice de deltas](historico/README.md)

### Contexto

O Rocket foi concebido como harness desktop de uso institucional, com identidade própria e interface em pt-BR.

### Decisão

Priorizar destinos de inferência locais ou institucionais, usando os fluxos existentes para Ollama, LM Studio e endpoints OpenAI-compatible conforme sua compatibilidade. Não configurar APIs comerciais diretas no perfil inicial. Manter capacidades fora do foco reversivelmente ocultas ou desativadas.

### Motivo

Atender ao perfil de uso previsto sem aumentar desnecessariamente o delta sobre a base.

### Impactos

- Verificar no código importado a configuração real de provedores, telemetria, login, marketplace e atualização.
- Tratar novas capacidades como trabalho separado, com critério próprio de aceite.

## DEC-003

**Cliente Rocket usa o contrato externo do Pleiades**

- **Data:** 2026-09-06
- **Status:** código e 19 testes locais importados; integração externa pendente
- **Responsáveis:** não informados na fonte
- **Referência:** [Especificação histórica do Rocket — Etapa 3](historico/rocket-etapa3.md)

### Contexto

O adapter inicial do Rocket usava um contrato de teste que foi substituído pela interface real do Pleiades no backup.

### Decisão

Manter no Rocket somente o adapter, a configuração de credenciais e modelos e o painel necessários para consumir o serviço externo. A integração histórica usa `/v1/app-version`, `/models` e `/v1/chat/completions`; a versão efetiva do contrato deverá ser alinhada com o futuro projeto `pleiades`.

### Motivo

Estabelecer uma fronteira verificável entre o harness e o serviço de inferência distribuída.

### Impactos

- Testar o **cliente Rocket** contra uma instância de teste do projeto externo.
- Concluir o aceite visual do painel, pendente no último registro do backup.
- Mudanças internas do servidor ou dos nodes são responsabilidade do projeto `pleiades`.

## DEC-004

**Separar Rocket e Pleiades em projetos distintos**

- **Data:** 2026-09-24
- **Status:** adotada
- **Responsáveis:** direção do projeto
- **Referência:** orientação de divisão do antigo `PleiadesRocket-backup`

### Contexto

O backup reúne código do harness e do serviço de inferência distribuída. A migração passará a produzir dois projetos.

### Decisão

Este repositório `rocket` contém o harness desktop e seu cliente de integração. Um projeto `pleiades`, ainda a ser criado, receberá servidor, nodes e documentação de sua implementação.

### Motivo

Dar a cada produto escopo, histórico de entregas, roadmap e decisões próprios.

### Impactos

- Não importar `pleiades/server/`, `pleiades/node/` ou testes internos desses componentes para `rocket`.
- Documentar aqui somente o contrato e os testes observáveis pelo cliente Rocket.

## DEC-005

**Documentar somente o Rocket neste repositório**

- **Data:** 2026-09-24
- **Status:** adotada
- **Responsáveis:** direção do projeto
- **Referência:** [Histórico do Rocket](historico/README.md) · [Roadmap](../ROADMAP.md)

### Contexto

A primeira adaptação documental havia trazido especificações dos dois produtos. A importação posterior do código manteve a mesma fronteira entre eles.

### Decisão

Manter como documentação ativa o estado, o plano, as entregas e as decisões do Rocket. Preservar aqui apenas a especificação histórica do adapter Rocket e um índice dos deltas relevantes do backup. As fontes completas continuam em `PleiadesRocket-backup` para a separação dos projetos.

### Motivo

Evitar que documentos internos do Pleiades pareçam parte do escopo ou das entregas do Rocket.

### Impactos

- Registrar e revalidar o código e as provas históricas após importar o harness.
- Atualizar este registro quando o contrato entre os projetos e as versões forem definidos.

## DEC-006

**Escopo global opcional na Biblioteca**

- **Data:** 2026-12-03
- **Status:** adotada
- **Responsáveis:** desenvolvimento do harness

### Contexto

O botão Biblioteca da navegação lateral fica acima dos workspaces, mas abria o mesmo painel do workspace selecionado. Instalações de skills, MCPs, plugins e aplicativos ficavam sempre em `.opencode/` daquele workspace, mesmo quando o usuário esperava uma configuração do host.

### Decisão

Oferecer um seletor **Este workspace | Todos os workspaces** no topo da Biblioteca, persistido por dispositivo. A Biblioteca da barra lateral esquerda inicia em **Todos os workspaces**, porque fica acima dos workspaces e representa o inventário do host; a Biblioteca dentro das configurações do workspace inicia em **Este workspace**. Cada superfície guarda sua própria preferência. O escopo global grava em `~/.config/opencode` e usa `readOpencodeConfig`/`writeOpencodeConfig` do processo principal, além dos novos IPCs `writeGlobalConfigFile` e `deleteGlobalConfigPath` para arquivos de skills, agentes e comandos.

O escopo global vale apenas para workspaces locais no desktop. Workspaces remotos continuam usando a configuração do workspace. A importação de plugins do GitHub usa um workspace local como área de preparo: o servidor materializa o pacote, o cliente copia os arquivos (incluindo referências e scripts) para o diretório global e remove a cópia de preparo.

### Motivo

O OpenCode já mescla configuração global e de projeto; faltava expor essa separação na interface. A Biblioteca da barra lateral representa o host, então começa no escopo global; a Biblioteca do workspace mantém o padrão em “Este workspace”, preservando o comportamento existente e evitando que MCPs globais entrem em todos os contextos sem escolha explícita.

### Impactos

- Skills, MCPs, plugins e provedores locais respeitam o escopo selecionado.
- A Biblioteca da esquerda abre em “Todos os workspaces” por padrão; a do workspace abre em “Este workspace”.
- O seletor Project/Global da seção de plugins acompanha o escopo da Biblioteca.
- Plugins do GitHub podem ser instalados globalmente via preparo em um workspace local.
- Serviços de nuvem e o marketplace sincronizado pelo servidor continuam escopados por workspace.
