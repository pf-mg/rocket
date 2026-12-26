---
up:
  - "[[rocket]]"
---
# Execução autônoma e batch

Mecanismo nativo do Rocket para executar lotes de tarefas prolongadas sem
interação contínua. A execução continua no servidor quando a interface é
fechada, persiste estado e pode ser retomada depois.

## Etapas entregues

| Etapa | Entrega |
|---|---|
| A — Autonomy Manager | Modos, política por sessão, hook `permission.ask`, autorização de artefatos e diretórios, plugin no runtime. |
| B — Artifact Validation | Validadores determinísticos, classificação, tentativas limitadas e pendências no journal. |
| C — Batch Execution | Planejamento em tarefas, dependências, concorrência limitada, persistência, retomada, cancelamento e relatório. |
| D — Execution Journal | JSONL sanitizado, consulta pela API, eventos de ferramenta/permissão e marcação de skills usadas. |

## Objetivo

Permitir que uma pessoa delegue solicitações como:

```text
Execute a skill Portal Institucional para os
períodos de janeiro a dezembro de 2026.

Gere um PDF para cada período.

Salve os resultados em:
~/Reports/Portal/2026/

Execute em modo autônomo.
```

O Rocket planeja, executa, valida os artefatos, registra o progresso e apresenta
um resultado consolidado. Autonomia não significa autorização irrestrita: a
política de autonomia só resolve perguntas de permissão já previamente
autorizadas.

## Modos

| Modo | Comportamento |
|---|---|
| `supervised` | Comportamento atual. Toda permissão é interativa. |
| `semi` | Operações autorizadas executam sem confirmação; as demais continuam aguardando ou bloqueadas conforme a política. |
| `fully` | Operações autorizadas executam do início ao fim. Operações não autorizadas são bloqueadas e registradas, sem interromper para pedir confirmação. |

O modo é escolhido na caixa de prompt, ao lado do modelo, e vale para a sessão
corrente. Novos workspaces começam em `supervised`; o padrão vem de
**Configurações → Permissões**, mas mudar o seletor não altera esse padrão.
Quando o modo não é `supervised`, o próprio seletor
muda de cor: bege/ouro para `semi` e vermelho para `fully`. Em `supervised`,
ele volta ao estilo neutro.

**Configurações → Permissões** define apenas o padrão e a política
pré-autorizada (diretórios, operações e tipos de artefato). A execução é
iniciada pelo compositor. O orquestrador de lotes continua disponível pela API
para execuções prolongadas, mas não é o caminho normal do chat. Os diretórios
aparecem como uma lista com **Adicionar pasta** e **Excluir**. Ao autorizar
**Executar comandos**, a tela exibe os padrões de shell permitidos, um por
linha.

## Seleção por sessão no compositor

1. O compositor carrega o modo padrão do workspace.
2. O usuário escolhe `Supervised`, `Semi-autonomous` ou `Fully autonomous`
   diretamente ao lado do modelo.
3. A escolha é persistida por workspace/sessão no app e enviada ao servidor.
4. O servidor grava a política no workspace e também em uma cópia global
   (`<config>/openwork/autonomy/policies/<session-id>.json`) para que o plugin
   a encontre mesmo quando o diretório do engine não é o workspace.
5. O plugin aplica essa política no hook `permission.ask`; em `fully`, uma
   operação fora da política é negada, nunca transformada em pergunta.

Em uma sessão nova, a escolha feita na tela inicial é reivindicada pela sessão
criada. Ao remontar o compositor, a política da sessão é reaplicada, o que cobre
reabertura do app e reinício do servidor.


## Permissões e autonomia

São dois conceitos independentes:

| Camada | Dono | Efeito |
|---|---|---|
| Permission Policy | OpenCode + configuração existente do OpenWork | Decide `allow`, `ask` ou `deny`. |
| Autonomy Policy | `apps/server/src/autonomy-policy.ts` | Decide o que fazer quando o engine pergunta (`ask`). |
| Permission hook | `openwork-autonomy.ts` | Aplica a política por sessão. |
| Artifact Policy | Campos `allowedDirectories` e `artifactTypes` | Restringe onde e o que pode ser criado. |

Regras de segurança:

- O plugin só altera `ask`. Um `deny` ou `allow` do engine nunca é ampliado.
- Escrita exige caminho dentro de um diretório autorizado e extensão de tipo
  autorizado.
- Diretórios internos do Rocket/OpenCode (modelos, skills, apps, MCPs e
  configuração compartilhada) são considerados internos e não geram pedido de
  pasta externa. Eles também entram como `allow` na configuração do agente do
  engine.
- O app tem uma rede de segurança: permissões e perguntas pendentes da sessão
  ativa são avaliadas pelo servidor e resolvidas automaticamente quando a
  política da sessão autoriza ou bloqueia. Perguntas usam a primeira opção,
  que é a recomendada.
- Diretórios amplos demais (`/`, raiz de volume e o próprio home) são rejeitados.
- A pasta temporária do sistema entra automaticamente em todas as sessões:
  `/tmp` no macOS e Linux e `%TEMP%` no Windows. Ela também vai para o
  allowlist de `external_directory` do engine, inclusive para políticas já
  gravadas. Use-a apenas para rascunhos; artefatos e downloads continuam
  restritos ao workspace. Em macOS, `/tmp` é um link para `/private/tmp` e as
  duas formas são aceitas. Como `/tmp` é gravável por outros usuários locais,
  não coloque dados sensíveis ali.
- Em `fully`, uma operação fora da política vira `deny` e é registrada no journal.
- `shell` só é autorizado quando listado. Os padrões de comando têm um conjunto
  seguro embutido (inspeção de arquivos e ferramentas de documento) e podem ser
  substituídos por `ROCKET_AUTONOMY_ALLOWED_COMMANDS`, com um padrão por
  linha, vírgula ou ponto e vírgula.
- A opção **Responder perguntas automaticamente** usa a primeira opção de cada
  pergunta, que é a recomendada pela interface. Perguntas sem opções ficam
  pendentes para uma pessoa.

### Downloads de páginas

Em abas abertas pelo agente, um download iniciado pela página não abre o
diálogo nativo de salvar. O Rocket intercepta o download na sessão do
navegador, grava em um diretório de staging do próprio aplicativo e a
ferramenta `browser_download` move o arquivo para o `destinationPath` absoluto
informado pelo agente. O resultado da ação informa `download: "captured"`
quando um clique ou navegação começou um download.

- O destino precisa ficar dentro de uma raiz de workspace local registrada no
  aplicativo. Arquivos existentes nunca são sobrescritos.
- A cópia recusa componentes simbólicos, confere dispositivo e inode do
  descritor aberto e não deixa arquivo vazio quando falha.
- Abas abertas pela pessoa continuam com o diálogo normal do Electron até o
  agente navegar ou agir nelas; a partir da primeira ação, os downloads dessa
  aba passam a ser capturados também.
- Cada aba mantém no máximo quatro capturas; o staging é apagado ao fechar a
  aba. Nenhuma listagem de arquivos é exposta ao agente.

Para manter downloads autônomos fora do workspace, registre a pasta de destino
como workspace local. Nesta versão, `allowedDirectories` da política de
autonomia e a pasta temporária do sistema não ampliam o destino de
`browser_download`.

### Abas do navegador

`browser_open` reutiliza a aba desta conversa no mesmo site (mesma origem) e
navega essa aba em vez de criar outra. É o que mantém funcionando sistemas
como o SEI, que rejeitam uma segunda aba na mesma sessão ou invalidam tokens
CSRF da aba já autenticada. Uma aba nova só é criada quando a conversa não tem
aba naquele site ou quando o agente passa `newTab: true`. `browser_navigate`
continua navegando apenas a aba indicada. A rota de navegação externa da
janela principal também reutiliza uma aba do mesmo site.

Quando a página abre uma aba ou janela (`target="_blank"`, `window.open`), ela
entra no painel como uma aba da mesma conversa, com a mesma sessão, o `opener` e
o corpo de formulários preservados. O recibo de `browser_act` lista essas abas
em `openedTabs`, e o agente continua pelo `tabId` indicado. Cada conversa aceita
até 20 abas antes de recusar novas aberturas pela página.

### Navegador externo por conversa

Cada conversa começa restrita ao navegador do Rocket. A linha exibida no stream
quando o agente navega alterna entre `builtin` e `external`, e a escolha vale a
partir da próxima ação, inclusive para subagentes daquela conversa.

- O processo principal guarda a escolha em `browser-scope.json`, dentro de
  `userData`. A ponte local só permite consultá-la; quem altera é a janela do
  aplicativo.
- O plugin `openwork-chrome-devtools` verifica cada chamada em
  `tool.execute.before`, em qualquer modo de autonomia. Em `builtin`, recusa
  comandos que abrem outro navegador (`open`, `xdg-open`, `start`, binários de
  navegadores, AppleScript, `webbrowser` do Python, Playwright e afins) e MCPs
  de automação de navegador. A recusa começa com `[builtin_browser_only]`.
- Se o aplicativo não responder à consulta, a restrição permanece. Sem o
  aplicativo desktop, não há navegador embutido e nada é recusado.
- Uso sem janela de um navegador com arquivo local, como gerar um PDF, continua
  permitido.
- Links de página para outros aplicativos (`mailto:`, reuniões) em abas do agente
  são recusados em `builtin` com `external_app_blocked`.

A detecção cobre os caminhos comuns, não é um isolamento: um arquivo de script
executado pelo agente ainda pode iniciar um navegador.

### Frames e proteções do SEI

`browser_observe` lista controles de iframes de mesma origem — a árvore, a
barra e os formulários do SEI — com `ref` e nome, inclusive imagens com
`title`/`alt` dentro de links. `browser_act` resolve esses refs e traduz as
coordenadas entre os frames e a área visível da página. Iframes de outra
origem continuam visíveis apenas em imagens.

O perfil padrão cobre o SEI em `sei5.example.test` e `sei*.example.test`. Nas abas
controladas pelo agente:

- Navegações para ações mutantes do SEI são bloqueadas na página principal e
  em qualquer frame: `documento_alterar*`, `documento_excluir*`,
  `documento_assinar*`, `documento_tramitar*`, `documento_cancelar*` e
  `procedimento_concluir*`.
- Cliques em controles do SEI cujo texto, título, alt ou valor contenha
  Salvar, Atualizar, Assinar, Concluir, Tramitar, Cancelar, Excluir, Alterar,
  Configurar ou Configurações são recusados, inclusive cliques por coordenada.
- A resposta é `protected_action` e nada é enviado à página. Abas abertas pela
  pessoa e não usadas pelo agente continuam normais.
- Páginas de configuração do SEI (`usuario_configurar`, `usuario_alterar`,
  `infra_configurar`) também são bloqueadas para o agente.

Quando o SEI exibe um processo não compartilhado, as observações trazem
`hints: [{ code: "sei_process_not_shared", ... }]` e um `notice` com a instrução
de registrar `PROCESSO_NAO_COMPARTILHADO` e seguir. A detecção olha os rótulos
da árvore renderizados em `rgb(204, 158, 128)`, que ficam com links inertes
(`about:blank`); o agente não precisa adivinhar pela imagem nem tentar abrir os
documentos. O mesmo aviso aparece no recibo de `browser_act` e em
`browser_extract`.

#### Configuração das guardas por domínio

As regras são editadas em **Configurações → Permissões → Guardas do
navegador**: à esquerda fica a lista de domínios com **Adicionar**, **Editar**
e **Excluir**; ao clicar em um domínio, o JSON das regras dele aparece à
direita com coloração de sintaxe e pode ser editado. **Salvar alterações**
valida o arquivo inteiro, grava de forma atômica e aplica as regras às
próximas ações do navegador sem reiniciar. **Restaurar padrões** apaga o
arquivo do usuário e volta ao perfil SEI embutido.

O arquivo fica em `browser-guards.json` dentro de `app.getPath("userData")`.
No macOS: `~/Library/Application Support/<perfil>/browser-guards.json` (no
perfil dev:
`~/Library/Application Support/com.differentai.openwork.dev/browser-guards.json`).
Também é possível apontar `OPENWORK_BROWSER_GUARDS_FILE` para outro caminho.
Editado direto no disco, ele é lido na inicialização (reinicie o app);
editado pela UI, vale na hora. [Exemplo completo com o perfil SEI](browser-guards.example.json).

Quando o arquivo existe, ele é a configuração inteira: perfis que não estão
nele não são herdados dos padrões. Sem o arquivo, valem os padrões embutidos.
Para acrescentar um domínio mantendo o SEI, use **Adicionar** na UI ou copie o
exemplo completo e adicione outro bloco em `sites`:

```json
{
  "id": "outro-sistema",
  "domains": ["painel.example.test", "*.example.test"],
  "navigation": {
    "path": "/admin/action",
    "actionParam": "op",
    "blockedActionPatterns": ["delete*", "aprovar*"],
    "offLimitsPatterns": ["settings"]
  },
  "labels": { "blockedTerms": ["apagar", "excluir"] },
  "hints": [{
    "code": "painel_somente_leitura",
    "when": { "titlePrefix": "Painel -", "selector": "span.trava", "color": "rgb(180, 180, 180)" },
    "message": "Painel em somente leitura; registre a pendência e siga."
  }]
}
```

Regras do schema:

- `version` deve ser `1`; `sites` é a lista completa de perfis, com `id` único.
- `domains` aceita host exato ou `*` (`sei*.example.test`, `*.example.test`).
- `navigation.blockedActionPatterns` e `offLimitsPatterns` aceitam `*` no fim
  ou no meio do valor de `actionParam`, sem diferenciar maiúsculas.
- `labels.blockedTerms` compara palavra inteira Unicode sobre
  texto/título/alt/valor do controle e do ancestral acionável.
- `hints[].when.selector` roda em todos os frames de mesma origem; o `color`
  computado é comparado sem espaços. O hint só aparece se houver ao menos um
  elemento casando seletor e cor (e `titlePrefix`, quando definido).
- Mensagens aceitam `{action}`, `{term}` e `{host}`.
- Um arquivo ausente usa os padrões; JSON inválido ou perfil inválido é
  rejeitado com aviso no log e cai nos padrões; nunca desliga as guardas. A UI
  não deixa salvar um JSON inválido.
- O arquivo fica em `userData`, não no workspace, para que o agente não possa
  enfraquecer as regras. Um workspace não consegue alterar essa configuração.

#### Documentos externos com visualizador PDF embutido

Quando o documento é um PDF externo, o SEI mostra o visualizador do
Chromium em um iframe/frame de extensão cuja barra de ferramentas não faz parte
do DOM da página. As observações, recibos de ação e `browser_extract` passam a
trazer um hint extra:

```json
{
  "code": "embedded_pdf_viewer",
  "message": "This page shows an embedded PDF viewer. ...",
  "viewer": { "x": 306, "y": 200, "width": 700, "height": 500 },
  "download": { "x": 906, "y": 232 }
}
```

`download` é a posição estimada (no viewport principal) do ícone de baixar
(seta para baixo) na barra do visualizador: `viewer.x + viewer.width - 100`,
`viewer.y + 32`. O agente deve observar com `includeImage` e clicar nessas
coordenadas; o download disparado pelo visualizador cai no mesmo
`will-download` da aba, é capturado em staging e `browser_download` salva no
workspace como qualquer outro download. O smoke nativo cobre o fluxo completo
com um PDF local em iframe.

### Padrões de shell

Os padrões de comando são editáveis em **Configurações → Permissões** quando
a operação **Executar comandos** está marcada. O valor inicial vem de
`ROCKET_AUTONOMY_ALLOWED_COMMANDS` ou do conjunto embutido, que cobre
inspeção de arquivos e ferramentas usuais de documento. A variável de ambiente
continua disponível para definir o padrão do servidor:

```sh
ROCKET_AUTONOMY_ALLOWED_COMMANDS="git status
ls *
cat *"
```

Também são aceitos vírgula ou ponto e vírgula como separadores. A variável é
lida ao normalizar a configuração; um estado vazio volta ao padrão embutido.

O padrão é comparado com o comando inteiro. Um `*` simples cobre argumentos sem
atravessar operadores de shell (`;`, `&&`, `||`, `|`, redirecionamentos), então
`cat *` não autoriza `cat arquivo; rm ...`. Para liberar qualquer comando,
use `**` deliberadamente.

Lista embutida: `pwd`, `ls`, `ls *`, `cat *`, `head *`, `tail *`, `wc *`,
`stat *`, `file *`, `which *`, `du *`, `df *`, `grep *`, `diff *`,
`pdftotext *` e `pdfinfo *`. Intérpretes e ferramentas capazes de executar ou
gravar código (`python`, `node`, `bun`, `pandoc`, `libreoffice` e `find`)
ficam fora do padrão e devem ser adicionados apenas se necessário.

## Componentes

| Componente | Arquivo | Responsabilidade |
|---|---|---|
| Política de autonomia | `apps/server/src/autonomy-policy.ts` | Modos, normalização, avaliação de permissões, arquivos de política por sessão. |
| Validação de artefatos | `apps/server/src/artifact-validation.ts` | PDF, DOCX, XLSX, PPTX, CSV, HTML, JSON, imagem e texto. |
| Journal e persistência | `apps/server/src/execution-journal.ts` | JSONL sanitizado e estado atômico por execução. |
| Orquestrador | `apps/server/src/execution-orchestrator.ts` | Plano, dependências, concorrência, retry, cancelamento, retomada e validação. |
| Runner OpenCode | `apps/server/src/execution-runner.ts` | Planejamento por LLM, sessão por tarefa, coleta de artefatos. |
| Plugin do engine | `apps/server/src/opencode-plugins/openwork-autonomy.ts` | Resolve apenas `permission.ask`; registra ferramentas usadas. |
| API | `apps/server/src/routes/autonomy.ts` | Configuração, política por sessão, criação, listagem, detalhe, cancelamento e retomada. |
| Compositor | `apps/app/src/react-app/domains/session/surface/composer/composer.tsx` | Seletor de modo com destaque visual por sessão. |
| Estado do compositor | `apps/app/src/react-app/domains/session/autonomy/session-autonomy-store.ts` | Modo por sessão/workspace persistido localmente. |
| Padrões | `apps/app/src/react-app/domains/settings/panels/autonomy-panel.tsx` | Modo padrão e política pré-autorizada, sem iniciar execuções. |

O plugin entra na configuração injetada do engine ao lado dos plugins nativos
existentes (`openwork-runtime-config.ts`).

## Armazenamento

Tudo fica no workspace, sem fila externa:

```text
<workspace>/.opencode/autonomous-executions/
├── config.json                  # política padrão do workspace
├── policies/
│   └── <session-id>.json        # autorização transitória por sessão
└── <execution-id>/
    ├── execution.json           # estado autoritativo e tarefas
    └── journal.jsonl            # eventos sanitizados
```

- `execution.json` é escrito com arquivo temporário + `rename`.
- O journal remove tokens, cookies, credenciais e limita strings/arrays.
- A política de sessão expira em 24 horas, é removida ao voltar para
  `supervised` e é reaplicada quando o compositor remonta.
- Execuções em lote concluídas podem ser limpas por retenção; o padrão é 30 dias.

## Fluxo

```mermaid
flowchart TD
  A[Pessoa inicia execução semi/fully] --> B[Orquestrador cria estado]
  B --> C[Planejador LLM devolve JSON de tarefas]
  C --> D[Valida dependências e ciclos]
  D --> E[Tarefas prontas executam]
  E --> F[Cria sessão OpenCode por tarefa]
  F --> G[Grava política da sessão]
  G --> H[Prompt da tarefa]
  H --> I[Plugin resolve apenas asks autorizados]
  I --> J[Coleta de artefatos]
  J --> K[Validação determinística]
  K -->|falha| L[Retry limitado]
  L --> E
  K -->|válido/avisos| M[Persiste tarefa e journal]
  M --> N{Dependentes?}
  N -->|sim| E
  N -->|não| O[Relatório consolidado]
```

O planejador devolve tarefas com `id`, `title`, `prompt`, `dependsOn` e
`expectedArtifacts`. Se a resposta não contiver JSON válido, o Rocket usa uma
tarefa única com a solicitação original e varre o diretório de destino.

## Batch e concorrência

- Tarefas independentes podem rodar em paralelo até `maxConcurrency`.
- O padrão é 1, para respeitar portais, sessões compartilhadas e sistemas
  externos. O limite máximo é 4.
- Dependências só liberam a tarefa quando a anterior termina como `completed` ou
  `completed_with_warnings`.
- Dependência com falha marca as dependentes como `blocked`.
- Tarefas independentes continuam mesmo quando uma falha.
- O resultado final é `completed`, `completed_with_warnings`, `failed`,
  `cancelled` ou `paused`.

## Validação

Nenhum artefato é considerado válido só porque existe.

| Tipo | Verificações principais |
|---|---|
| PDF | Cabeçalho `%PDF-`, marcador `%%EOF`, tamanho, abertura pelo PDFium e texto esperado quando disponível. |
| XLSX | Pacote OOXML, `xl/workbook.xml`, planilhas, cabeçalhos e conteúdo não vazio. |
| DOCX/PPTX | Estrutura OOXML, documento/slides e texto. |
| CSV | Conteúdo não vazio, colunas consistentes, cabeçalhos e texto esperado. |
| HTML/JSON | Estrutura mínima, JSON válido e texto esperado. |
| Imagens | Assinatura real do formato. |
| Texto | Conteúdo legível, sem NUL e texto esperado. |

Classificações: `validated`, `completed_with_warnings` e `failed`. Uma falha
pode gerar novas tentativas até `maxAttempts` (1 a 5). Operações negadas no
journal geram aviso e, com `onUnauthorized: "fail-task"`, bloqueiam a tarefa.

## Retomada, cancelamento e interface fechada

- O processo do servidor mantém o lote ativo; fechar a janela do app não o
  cancela.
- Ao reabrir, a tela de execuções consulta o estado persistido.
- Se o processo reiniciar, uma execução que estava `running` é marcada como
  `paused` na próxima leitura. Tarefas em execução voltam a `pending`.
- A pessoa pode retomar pelo botão **Retomar** ou pela API.
- Cancelar interrompe as sessões em andamento e marca tarefas pendentes como
  `cancelled`.
- O detalhe mostra modo, contagem de tarefas, falhas, artefatos, validações e
  eventos recentes do journal.

## API

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/workspace/:id/autonomy` | Política do workspace e caminho de armazenamento. |
| `PUT` | `/workspace/:id/autonomy/config` | Atualiza a política padrão. |
| `PUT` | `/workspace/:id/autonomy/sessions/:sessionId` | Aplica `supervised`, `semi` ou `fully` à sessão. |
| `GET` | `/workspace/:id/autonomy/executions` | Lista execuções e tarefas. |
| `POST` | `/workspace/:id/autonomy/executions` | Cria e inicia um lote. |
| `GET` | `/workspace/:id/autonomy/executions/:executionId` | Detalhe com journal recente. |
| `GET` | `/workspace/:id/autonomy/executions/:executionId/journal` | Journal completo (até 1000 eventos). |
| `POST` | `/workspace/:id/autonomy/cleanup` | Remove execuções antigas conforme `retentionDays`. |
| `POST` | `/workspace/:id/autonomy/executions/:executionId/cancel` | Cancela. |
| `POST` | `/workspace/:id/autonomy/executions/:executionId/resume` | Retoma. |

`POST /executions` retorna `202` e continua em segundo plano. O corpo aceita
`name`, `prompt`, `mode`, `destination`, `operations`, `allowedDirectories`,
`artifactTypes`, `onUnauthorized`, `allowQuestions`, `allowedCommands`,
`maxAttempts`, `maxConcurrency` e `model`.

## Integração com Skill Memory

O planejador recebe as skills do workspace com nome, descrição, trigger e
resumo da memória operacional quando existe. Cada tarefa executa pelo agente
normal, portanto a tool `skill` continua anexando a memória validada. O journal
registra as skills disponíveis com hash do `SKILL.md` e marca as que foram
carregadas durante as tarefas, permitindo rastrear qual versão participou da
execução.

A execução não duplica o Skill Memory: ela consome a interface existente e deixa
as propostas de atualização para o plugin de memória já instalado.

## Testes

```sh
cd apps/server
bun --conditions=development test \
  src/autonomy-policy.test.ts \
  src/artifact-validation.test.ts \
  src/execution-orchestrator.test.ts \
  src/execution-runner.test.ts \
  src/opencode-plugins/openwork-autonomy.test.ts

cd ../app
bun test tests/autonomy-panel.test.tsx tests/session-autonomy-store.test.ts
```

Os testes cobrem modos, política por sessão, bloqueio de operações não
autorizadas, artefatos autorizados, dependências, paralelismo, retry,
cancelamento, retomada, journal, validação de PDF/CSV/XLSX/HTML/JSON,
integração com skills, persistência do modo por sessão e renderização do painel
de padrões.

## Limitações conhecidas

- O planejamento depende do modelo escolhido. Um plano inválido cai para uma
  tarefa única, o que pode reduzir a paralelização.
- A validação de conteúdo em PDF depende do PDFium; PDFs digitalizados podem
  gerar apenas avisos quando não há camada de texto.
- A validação é determinística nesta versão. A revisão de conteúdo por um
  segundo agente não está habilitada por padrão.
- A retomada é explícita: o processo reiniciado marca execuções interrompidas
  como pausadas e não dispara operações externas sozinho.
- O isolamento de caminho é lexical. Symlinks que escapem do diretório
  autorizado são bloqueados na validação do artefato, mas a política de
  permissão não faz `realpath` de arquivos que ainda não existem.
- O plugin depende do hook `permission.ask` do runtime OpenCode. Em versões que
  não exponham esse hook, o comportamento volta a ser interativo.
- A interface de acompanhamento é intencionalmente simples: lista, progresso,
  detalhes e journal recente; não há dashboard gráfico nem edição de tarefas
  individuais.
- `shell` continua desabilitado por padrão e deve ser habilitado com padrões de
  comando sempre que possível.
- `browser_download` grava apenas dentro de workspaces locais registrados. Um
  destino em `allowedDirectories` fora do workspace ainda exige que a pasta
  seja registrada como workspace.
