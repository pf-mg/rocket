# Skill Memory

Memória operacional persistente para skills do Rocket.

## Objetivo

Permitir que uma skill acumule conhecimento operacional validado durante suas
execuções e o reutilize nas execuções seguintes, sem alterar o `SKILL.md` nem
exigir mudanças nas skills existentes.

O mecanismo é opcional, local e legível. Não depende de banco vetorial, RAG ou
serviço externo. A memória complementa as instruções originais; nunca as
substitui.

## Componentes

| Componente | Arquivo | Responsabilidade |
|---|---|---|
| Skill Memory Manager | `apps/server/src/skills-memory.ts` | Formato, configuração, validação, lock, escrita atômica, histórico e renderização. |
| Plugin do agente | `apps/server/src/opencode-plugins/openwork-skill-memory.ts` | Anexa a memória ao resultado da tool nativa `skill`, injeta o índice no system prompt e expõe as tools `skill_memory_*`. |
| API do servidor | `apps/server/src/server.ts` | Consulta da memória, configuração por skill e enriquecimento da listagem de skills. |
| Biblioteca | `apps/app/src/react-app/domains/settings` | Indicador de memória no card da skill e controles de configuração no detalhe. |
| Registro do plugin | `apps/server/src/openwork-runtime-config.ts` | Carrega o plugin no runtime OpenCode, ao lado dos plugins nativos existentes. |

O carregamento e a execução originais das skills continuam sob responsabilidade
do OpenCode. O plugin apenas observa a tool `skill` e anexa o conhecimento
depois que o `SKILL.md` já foi carregado.

## Armazenamento

A memória fica fora do diretório da skill, para sobreviver a reinstalações e
atualizações que substituem a pasta da skill:

```text
<workspace>/.opencode/skill-memory/
├── config.json                  # padrões do workspace
└── <nome-da-skill>/
    ├── config.json              # configuração específica da skill
    ├── memory.json              # conhecimento estruturado (autoritativo)
    ├── operational.md           # visão legível gerada a partir de memory.json
    └── history/
        └── 2026-12-11T13-04-24-493Z.md
```

- `memory.json` é a fonte de verdade.
- `operational.md` é uma renderização para inspeção humana e histórico.
- O diretório é escopado ao workspace onde o procedimento foi validado.
- Segredos, tokens, cookies e dados pessoais não devem ser gravados.

### Formato de `memory.json`

```json
{
  "schemaVersion": 1,
  "skill": "portal-relatorio-mensal",
  "system": "Portal institucional",
  "skillSource": {
    "path": ".opencode/skills/portal-relatorio-mensal/SKILL.md",
    "sha256": "...",
    "updatedAt": "2026-12-11T13:04:24.493Z"
  },
  "createdAt": "2026-12-11T13:04:24.493Z",
  "updatedAt": "2026-12-11T13:04:24.493Z",
  "procedures": [
    {
      "id": "abrir-relatorio-mensal",
      "title": "Abrir o relatório mensal",
      "steps": ["Abrir o portal", "Clicar em Estatísticas", "Abrir Relatórios mensais"],
      "system": "Portal institucional",
      "urls": ["https://portal.example/relatorios"],
      "selectors": { "statisticsMenu": "Estatísticas", "reportLink": "Relatórios mensais" },
      "navigation": ["Menu superior > Estatísticas"],
      "confidence": "confirmed",
      "status": "active",
      "discoveredAt": "2026-12-11T13:04:24.493Z",
      "lastValidatedAt": "2026-12-11T13:04:24.493Z",
      "source": "agent"
    }
  ],
  "errors": [],
  "failedProcedures": [],
  "revisions": [
    {
      "at": "2026-12-11T13:04:24.493Z",
      "source": "agent",
      "reason": "Primeira execução validada",
      "summary": "procedure \"Abrir o relatório mensal\" recorded (confirmed)"
    }
  ]
}
```

Campo de confiança:

- `confirmed`: procedimento observado funcionando de ponta a ponta.
- `provisional`: observação parcial ou de execução única.

Uma atualização `provisional` não sobrescreve passos `confirmed`. Um procedimento
obsoleto é movido para `status: "superseded"` e permanece no arquivo e no
histórico; nada é apagado.

## Configuração

Padrões do workspace e da skill usam o mesmo formato:

```json
{
  "enabled": true,
  "automaticUpdates": true,
  "preserveHistory": true
}
```

Precedência: padrões internos → `config.json` do workspace → `config.json` da
skill. A variável `OPENWORK_SKILL_MEMORY_DISABLED=1` desliga tudo no processo.

Valores iniciais:

| Chave | Padrão | Efeito |
|---|---|---|
| `enabled` | `true` | Carrega memória ao executar a skill e habilita as tools de memória. |
| `automaticUpdates` | `true` | Permite persistir propostas validadas do agente. |
| `preserveHistory` | `true` | Grava um snapshot em `history/` antes de cada mudança. |

A configuração também pode ser alterada pelo detalhe da skill em
**Configurações → Biblioteca**: os controles ficam em um cartão "Memória da
skill" no modal da skill, e o conhecimento acumulado aparece em "Memória
operacional". O card da skill exibe a contagem de procedimentos e alerta quando
o `SKILL.md` mudou desde a última gravação.

## Ciclo de execução

```mermaid
flowchart TD
  A[Agente carrega a skill] --> B{Memória habilitada?}
  B -- não --> C[SKILL.md original, sem alteração]
  B -- sim --> D{Existe memória?}
  D -- não --> E[Protocolo de primeira execução]
  D -- sim --> F[Memória anexada ao resultado da skill]
  E --> G[Agente executa e descobre]
  F --> G
  G --> H{Descoberta validada?}
  H -- não --> I[Nada é persistido]
  H -- sim --> J[Chamada skill_memory_update]
  J --> K[Validação, lock e escrita atômica]
  K --> L[memory.json + operational.md + history]
  L --> M[Próxima execução reutiliza o conhecimento]
```

Detecção de mudança:

1. O `SKILL.md` é lido e tem seu `sha256` registrado em `skillSource`.
2. Ao carregar a memória, se o hash atual divergir, o resumo expõe
   `skillChanged: true`.
3. Se um passo da memória falhar na interface atual, o agente deve:
   - não insistir no caminho antigo;
   - explorar e validar o novo caminho;
   - chamar `skill_memory_update` com `supersede` para o procedimento antigo e
     o novo procedimento validado.

## Tools expostas ao agente

| Tool | Uso |
|---|---|
| `skill_memory_read` | Lê o documento estruturado e o Markdown de uma skill. |
| `skill_memory_list` | Lista skills com memória e contagens. |
| `skill_memory_update` | Propõe atualizações validadas; o Manager decide o que persistir. |

O prompt do agente recebe:

- um bloco de memória operacional anexado ao resultado da tool `skill`;
- instruções para priorizar procedimentos confirmados, validar informações
  críticas, detectar divergências e não registrar hipóteses como fatos;
- um índice de skills com memória no system prompt, quando existir pelo menos
  uma memória no workspace.

## API

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/workspace/:id/skills/:name/memory` | Resumo, configuração, documento, Markdown e histórico. |
| `PATCH` | `/workspace/:id/skills/:name/memory/config` | Altera `enabled`, `automaticUpdates` e `preserveHistory`. |
| `GET` | `/workspace/:id/skills/:name/memory/history` | Lista os snapshots de histórico. |
| `GET` | `/workspace/:id/skills` | Inclui `memory` em cada skill. |
| `GET` | `/workspace/:id/skills/:name` | Inclui o resumo de memória da skill. |

## Integridade

- **Concorrência:** lock em `<skill>/.lock` com timeout e detecção de lock
  obsoleto. O lock é compartilhado por processos do engine.
- **Escrita atômica:** arquivos temporários no mesmo diretório e `rename`.
- **Falha na atualização:** a memória anterior permanece íntegra; um payload
  inválido é rejeitado antes de tocar nos arquivos.
- **Histórico:** cada mudança grava um snapshot legível antes da escrita, com
  motivo, resumo e o estado anterior completo.
- **Sem exclusão destrutiva:** procedimentos obsoletos são marcados, não
  removidos.
- **Execução malsucedida:** não há escrita quando nada foi validado.

## Testes

Testes unitários e de integração do plugin:

```sh
cd apps/server
bun --conditions=development test src/skills-memory.test.ts
bun --conditions=development test src/opencode-plugins/openwork-skill-memory.test.ts
pnpm typecheck
```

Cobrem: primeira execução sem memória, carregamento, reutilização, detecção de
`SKILL.md` alterado, supersessão, atualização validada, histórico, falha de
atualização, execuções concorrentes, desabilitação, compatibilidade com skills
antigas e round-trip das tools.

## Limitações conhecidas

- A descoberta de conhecimento continua sendo conduzida pelo agente; o Manager
  valida e persiste, mas não sintetiza aprendizados sozinho.
- Não há comparação automática de DOM. A detecção de obsolescência depende de o
  agente observar a divergência e propor a atualização.
- A memória é escopada por workspace e nome de skill. Skills globais com o mesmo
  nome compartilham a memória do workspace em que foram executadas.
- `operational.md` é gerado; edições manuais nele são substituídas na próxima
  atualização. A fonte de verdade é `memory.json`.
- A configuração é local ao workspace; não há sincronização entre máquinas.
- Não há revisão/aprovação humana obrigatória para atualizações automáticas.
  Desligue `automaticUpdates` para manter a memória somente leitura.

## Evoluções possíveis

- Propostas pendentes com aprovação humana quando `automaticUpdates` estiver
  desligado.
- Deduplicação semântica e ranking de procedimentos por sucesso/falha.
- Comparação assistida de DOM e seletores.
- Exportação/importação de memória junto de um workspace ou plugin.
- Painel de diffs entre snapshots de histórico.
