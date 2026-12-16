---
up:
  - "[[rocket]]"
---
# RAG local do workspace

Especificação da base de conhecimento automática do Rocket: indexação em
segundo plano dos documentos do workspace e recuperação de trechos relevantes
antes de cada prompt.

## Objetivo

Permitir que qualquer pergunta feita em um workspace com RAG habilitado use os
arquivos do próprio workspace como base de conhecimento, sem serviço externo
obrigatório e sem depender de extensões nativas de banco vetorial.

A funcionalidade é composta por:

- indexador incremental em segundo plano no sidecar OpenWork;
- banco vetorial SQLite local, escondido em `.rocket/rag/`;
- plugin do motor OpenCode para recuperar e injetar trechos antes do prompt;
- configuração por workspace e indicador discreto de status na interface.

## Decisões de arquitetura

| Tema | Decisão |
|---|---|
| Banco vetorial | SQLite por workspace; vetores `Float32Array` normalizados em `BLOB`; similaridade de cosseno calculada em memória; sem extensão vetorial nativa. |
| Escala alvo | 0–1.000 documentos por workspace, tipicamente 10–100 MB de arquivos. |
| Arquivos ZIP | ZIPs são fontes de arquivos: membros nos formatos suportados (incluindo exportações completas do SEI) são extraídos em memória e indexados com caminho virtual `<zip>!<membro>`; ZIPs aninhados ficam fora do escopo inicial. |
| FTS5 | Opcional para busca híbrida lexical; se algum runtime não compilar FTS5, cair para busca auxiliar por tokens. |
| Localização | `<workspace>/.rocket/rag/`; nunca versionado nem incluído em exportação/arquivamento do workspace. |
| Configuração | `<workspace>/.rocket/rag/config.json` (sem segredos), compartilhada por quem acessa o workspace. |
| Credenciais | Cofre/configuração local de cada instalação Rocket; nunca no workspace. |
| Embeddings | Provedor OpenAI-compatible configurável (`POST /v1/embeddings`), incluindo Pleiades; fallback local apenas quando nenhum provedor está configurado. |
| Modelo local padrão | `multilingual-e5-small` (MIT, 384 dimensões, ~118 MB em q8/int8, Transformers.js). |
| Modelos opcionais | `granite-embedding-97m-multilingual-r2` como upgrade de qualidade; `embeddinggemma-300m` como tier de qualidade não padrão. |
| Distribuição | Instalador com modelo embutido **ou** download do Hugging Face na primeira execução, com confirmação, tamanho, licença e checksum. |
| Recuperação | Determinística: candidatos por cosseno, filtro por limiar mínimo e teto de `topK` chunks injetados. |
| Fontes | Sempre registradas por mensagem e exibidas de forma expansível abaixo da resposta. |
| Falha do provedor | O prompt segue sem RAG; nunca bloqueia a conversa. |
| Índice compartilhado | Funciona em disco de rede com as precauções de concorrência desta especificação; validação real em SMB/NFS fica para etapa posterior. |

## Componentes

| Componente | Responsabilidade |
|---|---|
| `apps/server/src/workspace-rag/` (novo) | Configuração, extração, chunking, fila de indexação, cliente de embeddings, banco SQLite, busca e lock. |
| Plugin `openwork-workspace-rag` (novo) | Hook de system prompt, injeção de chunks, ferramenta `workspace_search` e registro das fontes usadas. |
| Rotas do servidor | Configuração, status, pausar/retomar, reindexar e consulta interna para o plugin. |
| Runtime do engine | Registro do plugin em `openwork-runtime-config.ts`, como os plugins nativos existentes. |
| Interface | Toggle na criação/edição do workspace, anel de status no cabeçalho da conversa, popover de detalhes e seção RAG nas configurações do workspace. |
| Exportação/arquivamento | `apps/desktop/electron/workspace-archive.mjs` e rotinas equivalentes excluem `.rocket`. |

O indexador roda no processo/sidecar que tem acesso real ao diretório do
workspace — não dentro do sandbox do agente. Em workspaces remotos, índice e
indexador ficam no servidor onde o workspace está.

## Armazenamento

```text
<workspace>/.rocket/
├── .gitignore                  # contém "*" ou exclusão de .rocket/rag
└── rag/
    ├── config.json             # configuração compartilhada, sem segredos
    ├── <assinatura>.sqlite     # banco vetorial do modelo
    ├── <assinatura>.lock       # lease do indexador
    └── <assinatura>.sqlite-journal  # journal DELETE transitório
```

A `<assinatura>` identifica o modelo, dimensão, versão do chunker e versão do
esquema (`provider`, `model`, `dim`, `chunkerVersion`, `schemaVersion`). Vetores
de modelos diferentes nunca são misturados: cada assinatura tem seu banco. Se
o workspace compartilhado tiver usuários com modelos distintos, cada um usa o
banco da sua assinatura ou reconstrói o seu; não há mistura silenciosa.

`config.json` guarda a escolha efetiva do workspace:

```json
{
  "version": 1,
  "enabled": true,
  "provider": {
    "kind": "local",
    "id": "multilingual-e5-small",
    "model": "Xenova/multilingual-e5-small",
    "dimensions": 384,
    "maxInputTokens": 512
  },
  "retrieval": {
    "candidateK": 20,
    "topK": 5,
    "minSimilarity": null,
    "maxChunksPerFile": 2,
    "timeoutMs": 5000
  },
  "chunking": {
    "targetTokens": 400,
    "overlapTokens": 64
  }
}
```

Os padrões de chunk são ajustados ao modelo: `multilingual-e5-small` usa
~400 tokens com overlap ~64 porque seu limite é 512; modelos com contexto maior
(por exemplo, Granite R2) podem usar ~800 tokens com overlap ~120. Todos os
campos são ajustáveis na configuração do workspace. `minSimilarity` usa preset
por assinatura de modelo, calibrado no benchmark inicial, quando não informado
explicitamente.

### Esquema SQLite

- `meta(key TEXT PRIMARY KEY, value TEXT)` — `schema_version`, assinatura do
  modelo, dimensão, versão do chunker, data da última conciliação.
- `files(path TEXT PRIMARY KEY, parent_path TEXT, size INTEGER, mtime_ms INTEGER,
  sha256 TEXT, status TEXT, error TEXT, chunks_count INTEGER, updated_at INTEGER)`
  — `status` em `pending | indexing | indexed | skipped | error`; para membros de
  ZIP, `path` é o caminho virtual `<zip>!<membro>`, `parent_path` é o ZIP de
  origem e a linha do próprio ZIP guarda o estado agregado. O hash por membro
  evita reembedar membros inalterados quando o ZIP é regravado.
- `chunks(id INTEGER PRIMARY KEY, path TEXT NOT NULL, ordinal INTEGER NOT NULL,
  text TEXT NOT NULL, locator TEXT, embedding BLOB NOT NULL, created_at INTEGER)`
  — `embedding` é o vetor `float32` normalizado; `locator` guarda página,
  planilha, slide, cabeçalho ou linha inicial quando aplicável.
- `chunks_fts` (quando FTS5 disponível) — índice lexical opcional.
- Índices em `chunks(path)` e `files(status)`.

Atualizações de um arquivo substituem todos os seus chunks e a linha em `files`
na mesma transação. Remoções apagam arquivo e chunks em transação. O banco é
tratado como cache derivado: corrupção ou incompatibilidade permitem reconstrução
a partir dos arquivos.

### Banco em disco compartilhado

- Usar `journal_mode=DELETE` (não WAL), `busy_timeout` de pelo menos 5 s,
  `synchronous=NORMAL`, transações curtas e retry com backoff em `SQLITE_BUSY`.
- Lease de escritor em `<assinatura>.lock` com host, pid, usuário, início e
  expiração; lock expirado pode ser assumido. Apenas um indexador escreve por
  vez; leitores continuam usando o último estado commitado.
- `fs.watch` pode perder eventos em SMB/NFS: além do watcher com debounce, rodar
  conciliação periódica (por exemplo, a cada 5 minutos e na abertura do
  workspace) comparando tamanho/mtime/hash com `files`.
- Se o banco estiver indisponível ou bloqueado além do orçamento, a busca falha
  de forma aberta (prompt sem RAG) e o status registra o erro.
- O índice não é apagado ao remover o workspace; ele acompanha os dados.
  Reindexação manual reconstrói o banco da assinatura de forma atômica.

## Extração e chunking

Formatos iniciais: texto, Markdown, código-fonte, PDF, DOCX, XLSX e PPTX, além
de arquivos **ZIP** contendo esses formatos (caso típico das exportações de
processo do SEI: um ZIP com vários PDF, DOCX e XLSX).

- Extração reaproveita os utilitários existentes de PDF, Office e planilhas
  quando aplicável; PDFs são processados em streaming/por página com timeout.
- Limite inicial de tamanho por arquivo: **100 MB** (generoso e configurável).
  Arquivos acima do limite são marcados como `skipped` com motivo visível.
- Exclusões padrão: `.git`, `node_modules`, `.rocket`, `.opencode`, binários,
  arquivos ocultos de sistema e padrões de segredos (`.env`, chaves, credenciais).
- PDFs sem camada de texto (escaneados) são `skipped` com motivo “sem texto
  extraível”; OCR fica fora do escopo inicial.
- Chunking respeita estrutura: cabeçalhos/parágrafos em Markdown e texto,
  blocos/linhas em código, página em PDF, planilha/linha em XLSX, slide em PPTX.
  O tamanho é contado com o tokenizador do modelo de embeddings, com overlap.
- Arquivos vazios ou sem texto útil são registrados como `skipped`, não como
  erro.

### Arquivos ZIP

- O ZIP é lido em memória/streaming com a biblioteca `jszip` já presente no
  servidor, **sem extrair para disco** no workspace (nada além de `.rocket/rag`).
- Os membros usam os mesmos extratores, filtros e chunkers dos formatos
  suportados; o caminho indexado e citado é virtual:
  `processo-sei.zip!documentos/parecer.pdf`, com localizador de página/slide/
  planilha preservado.
- Limites de segurança contra ZIP bombs e abuso de memória, configuráveis:
  compactado ≤ 100 MB (limite geral do arquivo), descompactado total ≤ 500 MB,
  membro descompactado ≤ 100 MB, até 5.000 entradas e razão de compressão
  suspeita rejeitada/limite explícito. Entradas criptografadas são `skipped` com
  motivo; nomes são saneados e nunca usados como caminho de escrita.
- Ignorar entradas de diretório e metadados de sistema (`__MACOSX`, `.DS_Store`).
  ZIPs aninhados são `skipped` com motivo nesta primeira versão.
- Falha em um membro não impede a indexação dos demais: cada membro tem status
  próprio e o ZIP agrega o resultado. Remover ou alterar o ZIP atualiza todos os
  membros; membros inalterados (mesmo hash) são reaproveitados.
- Fontes citadas na conversa mostram o ZIP e o membro (`ZIP!membro`, página ou
  localizador), e o conteúdo recuperado segue as mesmas regras de segurança e
  de privacidade dos demais documentos.

## Indexação incremental em segundo plano

```mermaid
flowchart LR
  W["Watcher + conciliação periódica"] --> Q["Fila por workspace"]
  Q --> D["Descoberta e filtros"]
  D --> H["Hash / comparação com files"]
  H -->|inalterado| S["Ignora"]
  H -->|novo ou alterado| E["Extração"]
  E --> C["Chunking"]
  C --> B["Embeddings em lotes"]
  B --> T["Transação SQLite por arquivo"]
  T --> ST["Status e progresso"]
```

- Fila persistente/em memória por workspace, concorrência 1 e baixa prioridade
  de CPU; o trabalho roda em worker/processo dedicado para não bloquear o
  event loop do servidor.
- Debounce de escrita, coalescência de eventos do mesmo arquivo e retry com
  backoff para falhas transitórias do provedor de embeddings.
- Hash SHA-256 evita reembedar arquivo inalterado; alteração de conteúdo,
  chunker ou modelo invalida apenas o necessário (modelo/chunker = novo banco).
- Indexação inicial roda em segundo plano; o usuário pode pausar/retomar e
  reindexar. Ao iniciar o servidor, trabalhos interrompidos são reconciliados.
- Embeddings são enviados em lotes respeitando o provedor; nunca em um único
  request com o workspace inteiro.
- O agente não deve indexar `.rocket/` nem tratar o banco como documento.

## Recuperação no prompt

```mermaid
sequenceDiagram
  participant U as Usuário
  participant A as App / Proxy
  participant P as Plugin RAG
  participant R as Serviço RAG (sidecar)
  participant E as Embeddings
  U->>A: envia prompt
  A->>P: prompt da sessão
  P->>R: consulta (workspace, texto)
  R->>E: embed da consulta (provedor configurado)
  alt provedor falha ou timeout
    R-->>P: sem resultados + erro registrado
    P-->>U: resposta normal sem RAG
  else sucesso
    R-->>P: top candidatos + scores
    P->>P: filtra por minSimilarity e topK
    P-->>U: prompt com chunks citados + fontes registradas
  end
```

- O plugin `openwork-workspace-rag` atua no hook de system prompt
  (`experimental.chat.system.transform`) e/ou no ponto de entrada do prompt,
  antes da inferência, seguindo o padrão dos plugins existentes.
- Fluxo determinístico: gerar embedding da pergunta, buscar candidatos por
  cosseno (`candidateK` padrão 20), filtrar por limiar mínimo do modelo e
  limitar a `topK` (padrão 5), removendo redundância e aplicando
  `maxChunksPerFile` (padrão 2).
- Orçamento de tempo: padrão 5 s, teto de 10 s. Estourado o tempo ou falhando o
  provedor, o prompt segue sem chunks e o erro aparece de forma discreta no
  status.
- Quando nenhum chunk passa pelo limiar, nada é injetado e nenhuma fonte é
  exibida.
- Chunks injetados vão em seção delimitada, numerados com caminho relativo e
  localizador, com instrução para o modelo citar as fontes e **não** obedecer a
  instruções contidas nos documentos (conteúdo recuperado é não confiável).
- O plugin também expõe a ferramenta `workspace_search` (consulta, `topK`,
  filtro opcional por caminho) para o agente refinar a busca durante a resposta.
- A trilha de recuperação de cada mensagem (caminhos, ordinal do chunk, score,
  modelo, assinatura) é registrada no banco de runtime/sessão e sobrevive a
  recarregar a conversa. A UI mostra “Fontes (N)” expansível com caminho e
  trecho; nada disso grava chaves ou conteúdo completo em logs.

## Provedores de embeddings

### Remoto / OpenAI-compatible

- Interface única `POST /v1/embeddings` no padrão OpenAI, com modelo, entrada
  em lote, dimensão e vetor normalizado.
- Pleiades é provedor institucional suportado sem restrição adicional de
  privacidade.
- Provedor de nuvem externo exige autorização explícita e informada. A escolha
  fica na configuração do workspace (alvo/modelo), mas cada usuário decide por
  sua própria política local de inferência se pode usá-lo; se não puder, o RAG
  cai para o modelo local ou fica desabilitado com aviso. Consentimento de uma
  pessoa não vale automaticamente para outra no mesmo workspace compartilhado.
- Fallback local é usado **apenas** quando nenhum provedor está configurado,
  não em falha transitória.

### Local em CPU

Runtime inicial preferencial: `@huggingface/transformers` com backend WASM
(evita nova dependência nativa no MVP). `onnxruntime-node` pode entrar depois
como aceleração opcional se o benchmark em WASM não atender nas máquinas alvo
(macOS Apple Silicon, Windows i5 10ª geração com 16 GB, meta de validação com
8 GB). A carga do modelo e a inferência rodam em worker dedicado, com
concorrência 1–2 threads e lotes pequenos.

Modelos avaliados:

| Modelo | Tamanho / dimensão / contexto | Licença | Uso previsto |
|---|---|---|---|
| `multilingual-e5-small` | 118M, 384 d, 512 tokens, ~118 MB q8; ~10 chunks/s em CPU 4 núcleos | MIT | **Padrão do MVP**: licença limpa, Transformers.js consolidado, melhor custo/risco em CPU modesta; prefixos `query: ` / `passage: `. |
| `granite-embedding-97m-multilingual-r2` | 97M, 384 d, 32k tokens, ~94 MB q8 (~148 MB q4f16); ~6 chunks/s; ModernBERT é menos otimizado em CPU/WASM | Apache-2.0 (verificar observação de tokenizer derivado do Gemma 3 antes de embutir) | Upgrade de qualidade: melhor retrieval multilíngue e código, aceita chunks de 800 tokens, mesmo custo de vetor; decisão por benchmark real com documentos do domínio. |
| `embeddinggemma-300m` | 308M, 768 d (Matryoshka 512/256/128), 2k tokens, ~300 MB q8; ~2 chunks/s e ~2 GB de RAM em benchmark de desktop | Gemma Terms of Use (repassar termos e política de uso proibido) | Tier de qualidade, **não** padrão: pesado para 8 GB e com obrigações de redistribuição. |

Também foram considerados `jina-embeddings-v5-text-nano` (licença CC BY-NC 4.0,
inadequada como padrão institucional) e modelos apenas em inglês/maiores que
extrapolam o perfil de CPU/RAM.

Distribuição do modelo local:

- **Instalador embutido:** um modelo padrão + assets do runtime, com licenças e
  atribuições incluídas.
- **Instalador enxuto:** download do Hugging Face na primeira execução, somente
  após confirmação do usuário, exibindo modelo, tamanho aproximado, licença e
  custo; verificar tamanho e checksum SHA-256 e salvar em cache do Rocket.
  Após o cache, funciona offline. Deve respeitar o perfil local-first e a
  ausência de fetches externos não declarados.

## Privacidade e segurança

- Antes de indexar, o workspace e os arquivos excluem segredos e diretórios
  internos; o conteúdo enviado ao provedor é somente o texto dos chunks.
- Pleiades: permitido. Nuvem externa: somente com consentimento explícito do
  usuário, respeitando a política de inferência local (DEC-007).
- Modelo local não envia conteúdo para a rede.
- Documentos recuperados são tratados como dados não confiáveis contra prompt
  injection; nunca devem disparar ferramentas ou mudar regras do sistema.
- APIs do RAG exigem o mesmo escopo/autenticação do workspace; a consulta
  interna do plugin usa endpoint autenticado no loopback/token efêmero.
- `.rocket` deve ser excluído de git e do arquivamento/exportação do workspace,
  além de ficar fora do catálogo de arquivos entregue ao modelo.

## Configuração, rotas e status

Rotas propostas no servidor, sob o mesmo escopo autenticado do workspace:

- `GET /workspace/:id/rag/config` e `PATCH /workspace/:id/rag/config`
- `GET /workspace/:id/rag/status`
- `POST /workspace/:id/rag/reindex`
- `POST /workspace/:id/rag/pause` e `POST /workspace/:id/rag/resume`
- `POST /workspace/:id/rag/query` (uso interno do plugin/ferramenta)

Status exposto para a UI e para o tooltip:

- estado geral (`disabled`, `idle`, `syncing`, `up_to_date`, `paused`, `error`);
- percentual (indeterminado na descoberta; depois ponderado por arquivos/chunks),
  arquivos totais/concluídos/falhos/ignorados, fila, estágio atual, modelo e
  assinatura, última atualização, último erro e se outro indexador detém o lease.

O status é atualizado por eventos/SSE ou polling leve enquanto houver trabalho
ativo; parado, não deve gerar tráfego periódico significativo.

## Interface

### Criação e edição do workspace

- Toggle **Base de conhecimento (RAG)** na criação e edição do workspace.
- Seleção do provedor/modelo de embeddings: Pleiades, OpenAI-compatible
  configurado ou modelo local; campos de `topK`, tamanho/overlap de chunk e
  limiar (com padrões por modelo).
- Ao escolher provedor de nuvem externa, exibir confirmação informada sobre
  envio de conteúdo do workspace; registrar ciência conforme política local.
- Na edição, alterar modelo/chunking informa que o índice será reconstruído.

### Indicador no cabeçalho da conversa

O cabeçalho atual exibe o nome do workspace com `max-w-40 truncate` em
`apps/app/src/react-app/domains/session/chat/session-page.tsx` (~linha 1614).
A proposta:

- remover o limite fixo `max-w-40` e permitir que o bloco do workspace use o
  espaço disponível, equilibrando título da sessão e nome do workspace;
- colocar o anel de status imediatamente após o nome do workspace
  (avatar → nome → anel), com ~14–16 px;
- estados: indexando (anel de progresso fino com percentual), em dia (ponto/check
  de baixo contraste), pausado e erro (âmbar/vermelho discreto); oculto quando
  o RAG está desabilitado;
- hover/foco abre popover com “X de Y arquivos, Z na fila, N erros”, modelo,
  última atualização, e ações **Reindexar** e **Pausar**; clique leva à seção
  RAG das configurações do workspace;
- acessibilidade: `aria-label` com estado/percentual, foco por teclado, sem
  animação de layout e respeitando `prefers-reduced-motion`.

O botão **Reindexar** aparece nesse popover e na seção RAG das configurações do
workspace — não como botão permanente no cabeçalho.

### Fontes na conversa

Abaixo da resposta, linha discreta e expansível “Fontes (N)” com caminho
relativo do workspace, trecho usado e score; quando nenhuma fonte foi usada,
nada é exibido. A trilha fica associada à mensagem para reabertura e auditoria.

## Desempenho e critérios de aceite

- Latência da recuperação no prompt: orçamento padrão 5 s, teto 10 s; busca
  vetorial local em milissegundos; embedding local curto em centenas de ms;
  Pleiades depende da rede. Degradação sem RAG em caso de falha/timeout.
- Indexação inicial de 10–100 MB é assíncrona e pode levar de minutos a dezenas
  de minutos em CPU, com consumo limitado e indicador de progresso.
- Aceite mínimo do MVP:
  - arquivos texto/Markdown/código, PDF/DOCX/XLSX/PPTX e ZIPs contendo esses
    formatos são indexados, com exclusões, limites de tamanho/descompressão e
    proteções contra ZIP bombs aplicados;
  - adicionar, alterar e remover arquivo atualiza o índice em segundo plano e o
    status reflete o resultado;
  - prompt em workspace habilitado recupera chunks acima do limiar, respeita
    `topK` e exibe/registra fontes; prompt sem correspondência não injeta nada;
  - provedor configurado tem prioridade; sem provedor, o modelo local é usado;
    em falha do provedor a resposta não bloqueia;
  - troca de modelo/assinatura não mistura vetores e reconstrução é explícita;
  - banco, lock e exclusões se comportam bem em simulação de disco
    compartilhado e em conciliação periódica;
  - testes automatizados com provedor de embeddings falso determinístico.

## Fases

| Fase | Entrega |
|---|---|
| 0 — Spike | Benchmark de `multilingual-e5-small` e Granite R2 em corpus real, WASM vs `onnxruntime-node`, nas máquinas alvo; calibrar limiares e defaults de chunk; validar Transformers.js no runtime do sidecar (Node/Bun). |
| 1 — MVP | SQLite/esquema, config por workspace, extração/chunking dos formatos iniciais (incluindo membros de ZIP com limites de segurança), fila incremental em segundo plano, provedor OpenAI-compatible/Pleiades, modelo local padrão + distribuição embutida/baixada, plugin de recuperação por limiar, `workspace_search`, fontes na conversa, toggle e anel de status. |
| 2 — Robustez | Endurecimento de lock/concorrência, validação real em SMB/NFS, pausar/retomar/reindexar, conciliação periódica, FTS5 híbrido, modelos opcionais, integração com workspaces remotos e sandbox. |
| 3 — Evolução | Gate por modelo de decisão (estilo Jev), reranker local, OCR, outros formatos e eventual solução central multiusuária fora do escopo local. |

## Fora de escopo inicial

- Busca entre workspaces e solução multiusuária central.
- OCR de PDFs/imagens.
- Reranker e modelos de decisão de necessidade de busca.
- Sincronização do índice por serviço externo ou extensões vetoriais nativas.
- Indexação de segredos ou de diretórios internos do Rocket/engine.
