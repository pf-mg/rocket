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
| 2026-12-07 | [DEC-007 — Proveniência da inferência e bloqueio de nuvem externa](#dec-007) | Adotada |
| 2026-12-07 | [DEC-008 — Modelos de documentos na Biblioteca](#dec-008) | Adotada; Fases 0 e 1 implementadas |
| 2026-12-09 | [DEC-009 — Pausas para perguntas e revisão de artefatos](#dec-009) | Adotada |
| 2026-12-10 | [DEC-010 — Workspace arquivado](#dec-010) | Adotada |
| 2026-12-11 | [DEC-011 — Autonomia separada das permissões](#dec-011) | Adotada |
| 2026-12-15 | [DEC-012 — RAG local do workspace](#dec-012) | Adotada; especificada |
| 2026-12-17 | [DEC-013 — Ajuda do usuário, tour guiado e site público](#dec-013) | Adotada; especificada |
| 2027-01-01 | [DEC-014 — Cadeia de confiança da instalação do Worker no Desktop](#dec-014) | Adotada |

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

### Ajuste posterior (2026-12-10)

Os seletores de escopo da Biblioteca (incluindo os de plugins e da configuração
avançada de MCP) foram escondidos e as instalações/edições passaram a usar
**Todos os workspaces** por padrão nas duas superfícies. A preferência guardada
no dispositivo é ignorada, e web/workspaces remotos mantêm o fallback para o
escopo do workspace. A implementação interna do escopo foi preservada para
permitir a limpeza futura caso a escolha por workspace não faça falta.

## DEC-007

**Proveniência da inferência e bloqueio de nuvem externa**

- **Data:** 2026-12-07
- **Status:** adotada
- **Responsáveis:** desenvolvimento do harness
- **Referência:** compositor, seletor de modelos e metadados de sessão em `apps/app/`

### Contexto

O Rocket é local-first, mas o usuário pode optar por um provedor de nuvem externa por conveniência ou velocidade. O Pleiades é remoto, porém institucional. A interface precisava deixar inequívoco quando a inferência sai da instituição sem transformar essa escolha em um alerta agressivo ou bloquear o fluxo por padrão.

### Decisão

Tratar a origem da inferência como um estado de primeira classe, com três valores: `local`, `institutional` e `external`.

- A classificação usa `providerId`, endpoint configurado e política, nunca o nome de exibição. Provedores comerciais conhecidos e chaves `lpr_*`/`openwork` permanecem externos mesmo atrás de um gateway local; provedores customizados com endpoint local/privado são locais/institucionais; endpoint público desconhecido é externo por padrão seguro.
- O compositor externo ganha o **Fio de Origem**: etiqueta `Nuvem externa`, linha pontilhada âmbar e nota de origem. Modelos locais e o Pleiades permanecem silenciosos.
- O seletor de modelos agrupa por **Neste computador / Rede institucional / Nuvem externa**; o modal completo exibe a mesma origem como selo.
- Mensagens de assistente guardam `providerID`/`modelID` nos metadados e exibem um `☁` discreto no rodapé quando a origem é externa.
- A autorização de nuvem externa é uma **política local de inferência do Rocket**, não uma política do Den/OpenWork Cloud. O Pleiades é a nuvem institucional e, quando publicar uma política, ela será a fonte padrão. O usuário pode sobrescrever a decisão nas configurações do App Pleiades.
- O padrão sem política do Pleiades e sem override local é **permitir**, sempre sinalizando a origem. A nuvem externa é usada apenas para inferência: o Rocket não adota conta, organização, workers ou outros recursos da OpenWork Cloud.
- O controle fica em **Biblioteca → Pleiades → Configuração → Política de inferência**, com as opções `Seguir o Pleiades`, `Permitir` e `Bloquear`. A escolha é persistida no `localStorage` do dispositivo.
- Quando bloqueada, a política filtra provedores externos do seletor e impede o envio quando um modelo externo já está selecionado, mantendo a troca de modelo disponível.

### Motivo

Dar transparência verificável sem punir o usuário: o estado local continua silencioso, o institucional continua discreto e apenas a nuvem externa recebe a assinatura âmbar. A política pertence ao domínio de inferência do Rocket/Pleiades, não ao domínio de conta ou organização da OpenWork Cloud.

### Impactos

- O contrato do Pleiades pode evoluir para publicar a política de nuvem externa; até lá, o padrão `follow` permite e o override local decide.
- Remover o vínculo da política com `packages/types/src/den/desktop-policies.ts` e com a tela de Conta Cloud.
- Heurísticas de origem devem ser revistas quando novos provedores ou padrões de endpoint forem adotados.
- Testes cobrem classificação, política de inferência, filtro de modelos, agrupamento e extração de metadados de proveniência.

## DEC-008

**Modelos de documentos na Biblioteca**

- **Data:** 2026-12-07
- **Status:** adotada; Fases 0 e 1 implementadas
- **Responsáveis:** desenvolvimento do harness
- **Referência:** [especificação de modelos de documentos](modelos-de-documentos.md)

### Contexto

A geração de relatórios e documentos pelo Rocket era pontual: o agente podia produzir um PDF bonito em uma semana e outro visualmente diferente na semana seguinte. Faltava um artefato durável que definisse aparência, estrutura e instruções de geração, sem exigir que o usuário soubesse CSS ou HTML.

### Decisão

Criar o componente **Modelo** na Biblioteca, representado por um pacote de arquivos versionável com `template.json`, `layout.html`, `instructions.md`, CSS, assets, dados de exemplo e arquivo de referência opcional.

- O filtro/seção **Modelos** entra ao lado de skills, comandos, agentes e plugins.
- O escopo padrão é o workspace; o escopo global continua opcional.
- A criação e a edição acontecem em um **Estúdio de Modelo** modal, próprio, com conversa por prompt, escolha do modelo de IA e pré-visualização com dados genéricos.
- A IA edita um rascunho isolado; salvar aplica de forma atômica, com desfazer e tratamento de conflito.
- O arquivo de exemplo pode ser guardado no pacote, mas não é publicado no Den por padrão.
- A gaveta de arquivos é somente leitura no MVP.
- PDF é gerado no desktop via `printToPDF`.
- O compartilhamento via Den tem como alvo um `objectType` de primeira classe `document-template`; o componente `custom` é apenas ponte de piloto.

### Motivo

Dar consistência visual e estrutural aos documentos produzidos ao longo do tempo, mantendo o usuário no fluxo de prompt e reaproveitando o motor OpenCode, os provedores e o sistema de plugins/marketplaces do Den.

### Impactos

- Fase 0 entregue: pacote `@openwork/document-templates`, caminhos de
  armazenamento, capacidades do servidor e API de inventário/render.
- Fase 1 entregue: rascunhos, agente `template-designer`, fence de ferramentas,
  streaming SSE, estúdio modal, seção Modelos na Biblioteca e pré-visualização.
- Novas rotas, taxonomia, tipos, armazenamento e UI na Biblioteca.
- Agente interno restrito para o Estúdio, com cerca de caminhos e sem shell/rede.
- Renderizador compartilhado, sanitização e pré-visualização em sandbox.
- Catálogo de modelos no contexto do agente e ferramenta de renderização.
- O Den precisará reconhecer `document-template` para o compartilhamento definitivo.
- A implementação deve preservar as sessões e as seções atuais da Biblioteca sem regressão.

## DEC-009

**Pausas para perguntas e revisão de artefatos**

- **Data:** 2026-12-09
- **Status:** adotada
- **Responsáveis:** desenvolvimento do harness
- **Referência:** ferramenta nativa `question` do motor OpenCode; cartão `QuestionPanel` em `apps/app`

### Contexto

O motor OpenCode já oferece a ferramenta nativa `question`, que pausa a execução e retoma com as respostas do usuário, e o app já tinha o cartão e os eventos `question.*`. Porém, o agente `openwork` é um agente customizado e herdava o default `question: "deny"` do motor; ferramentas com regra `*` deny ficam ocultas. Na prática, o modelo não conseguia perguntar durante a execução e precisava encerrar o turno com a pergunta em prosa. Também não havia como exibir um artefato para revisão antes de uma ação.

### Decisão

Habilitar a ferramenta nativa `question` no agente `openwork` e usar o mesmo cartão como checkpoint de conteúdo, sem criar um fluxo de aprovação paralelo ao gate de permissão.

- O agente `openwork` declara `permission.question: "allow"` e o prompt orienta a pausar para decidir, confirmar ou corrigir em vez de encerrar o turno.
- O corpo da pergunta é renderizado como Markdown; um bloco cercado por ```` ```html ```` é exibido em `iframe` com `sandbox=""` e CSP restritiva, após sanitização.
- O schema continua fechado: o modelo escolhe cabeçalho, pergunta, opções e se aceita resposta livre; não escolhe widgets, cores ou layout.
- O checkpoint pergunta "o quê, exatamente?" e não substitui o gate de permissão: um artefato aprovado ainda passa pela permissão da ação.
- Entregáveis visíveis (PDF, documento, planilha, apresentação, site, imagem ou rascunho de e-mail) são apresentados para revisão antes da resposta final, com opções "Aprovar" e "Ajustar", salvo quando o usuário pedir explicitamente para entregar sem revisão. Quando o usuário pede opções, o agente faz dois checkpoints: escolha e resultado.
- A paridade V2 traduz `question.v2.asked/replied/rejected`, lista por `/api/question/request` e responde por `/api/session/{id}/question/{requestId}/reply`.

### Motivo

Reaproveitar o primitivo de pausa do motor e a UI existente, manter o delta pequeno sobre a base aberta e cobrir os dois casos de uso sem introduzir um novo subsistema de aprovação: perguntas durante a execução e revisão de um artefato antes de agir.

### Impactos

- O agente `openwork` passa a expor `question` em `tools`; diagnósticos e configuração efetiva refletem a regra `allow`.
- Respostas de perguntas V2 passam por `client.v2.session.question.reply`; perguntas V1 continuam em `client.question.reply`.
- Eventos V2 são traduzidos para o contrato legado `question.*`, com `protocol: "v2"` no pedido pendente.
- O cartão de pergunta agora renderiza Markdown e pré-visualização HTML sanitizada; textos longos ficam em área rolável, e links para arquivos do workspace abrem o artefato no painel.
- Não há execução headless, resposta por canal externo nem aprovação entre pessoas.

## DEC-010

**Workspace arquivado**

- **Data:** 2026-12-10
- **Status:** adotada
- **Responsáveis:** desenvolvimento do harness

### Contexto

A sidebar permitia arquivar apenas sessões (`session.time.archived` do OpenCode). Um workspace acumula sessões, arquivos e configurações, mas só podia ser removido da sidebar — não havia uma forma não destrutiva de tirá-lo da lista principal sem perder o acesso.

### Decisão

Adicionar `archivedAt` ao `WorkspaceWire` e ao `WorkspaceInfo` do servidor. Arquivar preenche o timestamp com `Date.now()`; desarquivar remove o campo. A ação fica no menu `...` do workspace ("Arquivar workspace" / "Desarquivar workspace") e usa o mesmo par ícone/texto das sessões. Workspaces arquivados saem da lista reordernável e aparecem em uma única seção colapsável "Arquivados" no fim da sidebar, junto com as sessões arquivadas. O mesmo `WorkspaceSidebarGroup` dos ativos é reaproveitado, e ícones de pasta (`FolderClosed`) e de conversa (`MessageSquareText`) identificam cada tipo, com contagens separadas no cabeçalho. Cada workspace arquivado começa recolhido — inclusive o selecionado — e abre apenas quando o usuário expande, usando um estado local que não interfere no estado de expansão dos workspaces ativos.

A mutação é gravada nos dois lugares de origem que existem hoje: `PATCH /workspaces/:id/archived` no openwork-server (persistido em `configPath`, com auditoria) e o IPC `workspaceSetArchived` no desktop (persistido em `openwork-workspaces.json`). O handler do app tolera a ausência do workspace em uma das origens, porque workspaces remotos são gerenciados apenas pelo desktop.

### Motivo

Espelhar o modelo já aceito para sessões: arquivar é não destrutivo, preserva sessões e arquivos em disco e permite desfazer. Manter o campo no registro do workspace (em vez de um índice local separado) evita que a mesclagem entre servidor e desktop ressuscite o estado anterior.

### Impactos

- Workspaces arquivados não aparecem na lista principal nem entram na reordenação; a seção "Arquivados" começa fechada, como a de sessões.
- A sessão selecionada em um workspace arquivado continua acessível — arquivar não muda a seleção nem descarrega a engine.
- O campo `archivedAt` é opcional e retrocompatível: registros antigos são tratados como ativos.
- Novas chaves i18n `workspace_list.archive_workspace`, `unarchive_workspace`, `archived_label`, `archive_failed` e `unarchive_failed` foram adicionadas a todos os idiomas.

## DEC-011

**Autonomia separada das permissões**

- **Data:** 2026-12-11
- **Status:** adotada
- **Responsáveis:** desenvolvimento do harness
- **Referência:** [Execução autônoma e batch](execucao-autonoma.md)

### Contexto

O Rocket já tinha sessões interativas, permissões avaliadas pelo OpenCode e plugins no runtime do engine. Faltava permitir lotes longos sem confirmar cada operação previamente autorizada, mantendo os bloqueios existentes e a possibilidade de acompanhar a execução depois.

### Decisão

Manter permissões e autonomia como camadas independentes. A permissão continua sendo do engine; a política de autonomia só responde a `permission.ask`, nunca converte um `deny` em `allow`. A autorização é registrada por execução e por tarefa em um arquivo transitório lido por um plugin no processo do engine.

A execução em lote é local e persistida em `.opencode/autonomous-executions`, sem fila externa. O orquestrador usa tarefas com dependências, concorrência padrão 1, retry limitado, validação determinística de artefatos e journal JSONL sanitizado. A retomada após reinício do processo é explícita; execuções interrompidas são marcadas como pausadas.

### Motivo

Reutilizar o gate de permissão e o runtime de sessões existentes sem duplicar autorização, manter o delta pequeno e garantir que o comportamento supervisionado continue idêntico. A fila em memória + estado em disco é suficiente para o uso desktop e evita infraestrutura distribuída prematura.

### Impactos

- O plugin `openwork-autonomy` entra na configuração injetada do engine e depende do hook `permission.ask`.
- Escritas autônomas exigem diretório e tipo de artefato previamente autorizados; diretórios amplos são recusados.
- O modo supervisionado não cria execução em segundo plano.
- O compositor ganhou o seletor de modo por sessão e uma pílula de aviso; **Configurações → Permissões** define apenas o padrão e a política pré-autorizada, sem iniciar execuções.
- A validação de conteúdo por um segundo agente e a retomada automática após reinício ficam fora desta primeira versão.

## DEC-012

**RAG local do workspace**

- **Data:** 2026-12-15
- **Status:** adotada; Fase 1 implementada (Fase 0 pendente)
- **Responsáveis:** desenvolvimento do harness
- **Referência:** [RAG local do workspace](rag-workspace.md)

### Contexto

O Rocket permitia conversar sobre um workspace, mas não usava os documentos do próprio workspace como base de conhecimento de forma automática. A proposta era criar um RAG local, configurável, com banco vetorial escondido dentro do workspace, atualização incremental e fallback para embeddings locais em CPUs medianas.

### Decisão

Indexar os documentos do workspace em segundo plano em um SQLite local em `.rocket/rag/`, com vetores `Float32Array` normalizados em `BLOB` e similaridade de cosseno em memória, sem extensões vetoriais nativas. O banco é derivado dos arquivos, acompanha-os e não é apagado ao remover o workspace; fica excluído de git e de exportação/arquivamento.

A configuração compartilhada do workspace fica em `.rocket/rag/config.json` (modelo/provedor, `topK`, chunk/overlap, limiar e toggle), sem segredos; credenciais pertencem a cada instalação. Embeddings usam o contrato OpenAI-compatible `POST /v1/embeddings` — com Pleiades como provedor institucional — e o fallback local é usado apenas quando nenhum provedor está configurado. O modelo local padrão do MVP é `multilingual-e5-small` (MIT, 384 dimensões, ~118 MB q8), com distribuição embutida no instalador ou download do Hugging Face confirmado pelo usuário; `granite-embedding-97m-multilingual-r2` fica como upgrade candidato a benchmark e `embeddinggemma-300m` como tier de qualidade não padrão.

Antes de cada prompt em workspace habilitado, um plugin do motor recupera candidatos por cosseno, filtra por limiar mínimo do modelo e injeta no máximo `topK` chunks (padrão 5), registrando e exibindo as fontes usadas; falha ou timeout do provedor não bloqueia a conversa. A evolução para um modelo de decisão de necessidade de busca fica para fase posterior. O índice compartilhado em disco de rede funciona com `journal_mode=DELETE`, lease de indexador, retry e conciliação periódica, com validação real em SMB/NFS adiada. A interface ganha toggle na criação/edição do workspace e anel discreto de status junto ao nome do workspace no cabeçalho da conversa, com popover de detalhes e ações de reindexar/pausar.

### Motivo

Atender ao perfil local-first e institucional do Rocket sem novo serviço ou dependência nativa de banco vetorial, manter o delta pequeno e usar mecanismos existentes de SQLite, plugins do engine, watcher e extração de documentos. A escala de 0–1.000 documentos e 10–100 MB por workspace não exige infraestrutura vetorial dedicada.

### Impactos

- Novos módulos de indexação e busca no sidecar, plugin `openwork-workspace-rag`, rotas de configuração/status e UI de status/fontes.
- Formatos iniciais: texto, Markdown, código, PDF, DOCX, XLSX e PPTX, além de ZIPs contendo esses formatos (exportações do SEI), extraídos em memória com limites contra ZIP bombs, caminho virtual `ZIP!membro` e ZIPs aninhados adiados; limite inicial de 100 MB; exclusões de `.git`, `node_modules`, `.rocket`, `.opencode`, binários e segredos.
- Nuvem externa exige consentimento explícito e respeita a política de inferência local (DEC-007); Pleiades é permitido.
- `.rocket` passa a ser excluído das rotinas de arquivamento/exportação do workspace.
- Benchmark de modelos e runtime local (WASM vs `onnxruntime-node`) antecede a fixação definitiva do modelo opcional e dos limiares.

## DEC-013

**Ajuda do usuário, tour guiado e site público**

- **Data:** 2026-12-17
- **Status:** adotada; especificada
- **Responsáveis:** desenvolvimento do harness
- **Referência:** [Ajuda do usuário, tour guiado e site público](ajuda-do-usuario.md)

### Contexto

O Rocket herdou o menu `Docs` apontando para a documentação do OpenWork e não tem orientação própria para usuários iniciantes. A documentação de produto precisa funcionar em ambientes institucionais sem internet, acompanhar o idioma da interface (pt-BR e inglês) e servir também como site público e base de conhecimento do agente.

### Decisão

Manter uma única fonte de conteúdo em `docs/usuario/{pt-BR,en}/`, compilada para três destinos: central de ajuda interna e offline em `/help`, site público em `apps/site/` no GitHub Pages da organização `pf-mg` e, na Fase 2, ferramentas de consulta do agente.

O primeiro uso combina um tour essencial com holofote, incluindo arquivos e navegador, e um checklist não bloqueante “Comece por aqui” na barra lateral; o estado fica no perfil local, sem login. O feedback usa formulário interno com prévia do diagnóstico sanitizado e ações de copiar/salvar, com envio opcional para um Cloudflare Worker que abre issue em repositório privado. O Rocket continua sem conta de usuário; não há nova caixa de e-mail.

### Motivo

Atender ao perfil local-first e institucional sem duplicar conteúdo nem introduzir autenticação ou infraestrutura de suporte desnecessárias, mantendo pequeno o delta sobre a base aberta (DEC-001).

### Impactos

- Novo contrato de conteúdo em `docs/usuario/` e script de compilação com validação de paridade entre idiomas.
- Nova rota `/help` e componentes de tour, checklist e feedback no app; links de Docs do Electron e do command palette passam a apontar para o Rocket.
- Novo app `apps/site/` e workflow de GitHub Pages; código do Worker em `services/feedback-worker/`.
- Regra de manutenção: mudança de tela ou fluxo atualiza a documentação e o tour no mesmo PR.

## DEC-014
**Cadeia de confiança da instalação do Worker no Desktop**
- **Data:** 2027-01-01
- **Status:** adotada
- **Responsáveis:** desenvolvimento do Desktop
- **Referência:** `apps/desktop/electron/pleiades-worker.mjs`, `apps/desktop/electron/pleiades-tls.mjs`
### Contexto
A seção “Pleiades Worker” baixa `/worker-bundles/manifest.json` e o instalador (`install.ps1` ou `install.sh`) do mesmo servidor e confere o SHA-256 e o tamanho do instalador contra o manifesto. Como os dois vêm do mesmo servidor, o hash só prova integridade em relação a esse servidor; não prova que o servidor é o da instituição.
### Decisão
A confiança vem da cadeia **Platform_CA → certificado TLS do gateway → hash do manifesto → instalador**:
1. **Platform_CA.** É o certificado configurado em “Raiz extra confiável (PEM)” (`pleiades-tls.json`), associado ao host do servidor Pleiades.
2. **TLS.** Antes de qualquer download, o Desktop faz um handshake TLS com o gateway confiando somente na Platform_CA, com a verificação de certificado e de nome de host sempre ligada. Sem Platform_CA configurada (`platform_ca_missing`), com host diferente do configurado (`platform_ca_host_mismatch`) ou com certificado não emitido por ela (`certificate_untrusted reason=<código TLS>`), a instalação é recusada e nada é baixado nem executado.
3. **Manifesto e instalador.** Os downloads passam por `electronNet.fetch`, cuja sessão aplica a mesma Platform_CA ao host do Pleiades sem caminho de “continuar mesmo assim”. O SHA-256 e o tamanho do instalador são conferidos contra o manifesto antes de gravar o arquivo (`hash_mismatch`).
4. **Execução.** No Windows, `-ExecutionPolicy Bypass` fica somente na linha de comando do processo filho (escopo de processo): nada é gravado no registro nem na política da máquina ou do usuário. O instalador baixado não é assinado; a confiança nele vem dos passos 1 a 3.
### Motivo
Fechar a lacuna entre “o hash confere” e “o servidor é o esperado”, sem desligar a verificação TLS e sem persistir mudança de política do PowerShell.
### Impactos
- Quem usa um gateway com certificado da Platform_CA precisa configurar a raiz extra antes de instalar o Worker pelo Desktop; o modo `system` só devolve o comando e não baixa nada.
- O handshake de verificação e o download são conexões separadas; a sessão do Electron reaplica a Platform_CA no download.
