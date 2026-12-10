---
up:
  - "[[rocket]]"
---
# Modelos de documentos e apresentações

**Status:** decisões de produto aceitas; Fases 0 e 1 implementadas; fases 2–4 pendentes<br>
**Versão:** 0.4<br>
**Data:** 2026-12-07

## 1. Resumo executivo

O Rocket já trata apps, conexões, MCPs, skills, comandos, agentes e plugins como
componentes reutilizáveis da Biblioteca. Falta um componente para aquilo que o
usuário produz com o Rocket: **documentos**.

A proposta é criar o conceito de **Modelo** (document template): um pacote de
arquivos versionável, com CSS, HTML de layout, assets, instruções para o agente e
dados de exemplo. O modelo define a aparência e a estrutura de um tipo de
documento — por exemplo, “Relatório Mensal UGE” — para que a geração da próxima
semana, do próximo mês e do próximo ano seja visual e estruturalmente coerente.

O usuário não precisa saber CSS. Ele cria e edita o modelo conversando com um
modelo de IA em uma **janela flutuante própria**, o **Estúdio de Modelo**, que não
reaproveita a janela de sessão do workspace. Pode anexar um arquivo de exemplo
(PDF, DOCX, PPTX, HTML, Markdown, imagem) e ver o resultado renderizado com dados
genéricos antes de salvar.

O backend continua usando o mesmo motor OpenCode e o mesmo catálogo de modelos de
IA, mas a conversa do Estúdio é interna, isolada e invisível na lista de sessões.
O modelo resultante é um pacote estático, sem JavaScript e sem acesso à rede, o
que mantém a pré-visualização e a geração previsíveis e seguras.

Este documento define o produto, o formato do pacote, a API, a experiência da
janela, o pipeline de edição por IA, a renderização, a integração com a geração de
documentos, os requisitos de segurança, os testes e o plano de implementação.

---

## 2. Problema e objetivo

### 2.1 Problema atual

Hoje, ao pedir um relatório, o agente pode:

- acessar a rede e baixar dados;
- usar uma skill de design (por exemplo, `impeccable`);
- gerar um PDF bonito naquele momento.

Na semana seguinte, o mesmo pedido pode produzir outro documento completamente
diferente: outra capa, outra tipografia, outra hierarquia, outras cores, outro
rodapé. Não existe um artefato durável que diga “este é o padrão do relatório
mensal da organização”.

### 2.2 Objetivo

Criar um componente de Biblioteca chamado **Modelo** que:

1. seja um pacote de arquivos reutilizável e versionável;
2. seja criado e editado por prompt, com escolha do modelo de IA;
3. aceite um arquivo de exemplo como referência;
4. tenha pré-visualização com dados genéricos;
5. seja usado pelo agente para gerar documentos consistentes;
6. não exija conhecimento de CSS, HTML ou Git do usuário final;
7. não interfira nas sessões normais do workspace.

### 2.3 Não objetivos do MVP

- Editar documentos finais dentro do Rocket.
- Substituir o editor de texto ou o editor de slides.
- Garantir conversão perfeita de qualquer PDF/DOCX em template.
- Compartilhar modelos entre organizações via Den.
- Executar JavaScript arbitrário dentro de um modelo.
- Gerar apresentações completas no MVP (o formato já nasce preparado para isso).

---

## 3. Decisões de produto

| # | Decisão | Escolha proposta | Motivo |
|---|---|---|---|
| D1 | Nome na interface | **Modelos** / **Modelo de documento** | “Modelo” é o termo que o usuário já usa; “modelo de IA” fica explícito quando necessário |
| D2 | Nome no código | `template`, `TemplateManifest`, `DocumentTemplate` | Evita colisão com “model” de LLM |
| D3 | Unidade de armazenamento | Pacote de arquivos com `template.json` | Permite CSS, imagens, fontes, exemplos e instruções |
| D4 | Onde aparece | Filtro/seção da Biblioteca, ao lado de Skills, Comandos etc. | É um componente da mesma estante |
| D5 | Escopo | Workspace por padrão; global opcional | O modelo pode ser específico do projeto ou reutilizável em todos |
| D6 | Edição | Prompt-first, com editor de arquivos avançado | O usuário não precisa saber CSS |
| D7 | Janela | Modal flutuante grande e próprio (Estúdio) | Não se confunde com a sessão do workspace |
| D8 | Inferência | Sessão interna oculta no motor OpenCode, com agente restrito | Reaproveita providers, modelos, streaming e auth sem criar um segundo runtime |
| D9 | Pré-visualização | Iframe isolado com dados de exemplo | Mostra o resultado real sem executar código do modelo |
| D10 | Renderização | HTML + CSS estáticos; PDF por impressão/Chromium | Simples, determinístico e multiplataforma |
| D11 | Geração de documentos | Catálogo de modelos no contexto do agente + seleção explícita | Consistência sem quebrar o fluxo atual |
| D12 | Apresentações | Mesmo formato, `kind: "presentation"`, fase posterior | Evita retrabalho de schema e UI |
| D13 | Arquivo de exemplo | Guardado no pacote; fora do publish do Den por padrão | Preserva a referência sem expor conteúdo sensível |
| D14 | Gaveta de arquivos | Somente leitura no MVP | O usuário não precisa editar CSS/HTML |
| D15 | Compartilhamento | Fase 4, via plugin/config object do Den; alvo `document-template` de primeira classe, com `custom` como ponte de piloto | Reutiliza versionamento, marketplaces e permissões existentes |

---

## 4. Escopo e fases

### 4.1 MVP (fase 1)

- Seção **Modelos** na Biblioteca, com busca, tags e escopo.
- Criar modelo do zero por prompt.
- Editar modelo existente por prompt.
- Escolher o modelo de IA usado no Estúdio.
- Anexar arquivo de exemplo e usá-lo como referência.
- Pré-visualizar com dados genéricos.
- Validar o pacote antes de salvar.
- Salvar, duplicar, renomear, excluir e exportar/importar.
- Aplicar alterações de forma atômica, com desfazer do rascunho.
- Modelo de documento (`kind: "document"`).

### 4.2 Fase 2

- Integração explícita com o composer (`+` → Modelos) e/ou menção `@modelo`.
- Ferramenta `template_render` para o agente.
- Exportação para PDF no desktop via Chromium offscreen.
- Histórico de versões e restauração.
- Miniatura do modelo na Biblioteca.
- “Salvar documento atual como modelo”.

### 4.3 Fase 3

- Modelos de apresentação (`kind: "presentation"`), com slides 16:9.
- Exportação PPTX.
- Detalhamento de layout por slide.
- Editor visual de páginas/slides (além do prompt).

### 4.4 Fase 4

- Compartilhamento via Den (componente `document-template` em plugins). Ver
  seção 18 para o desenho completo.
- Modelos organizacionais e marketplace.
- Aprovação e governança de modelos publicados.
- Janela destacável em `BrowserWindow` separada (opcional).

---

## 5. Conceito e taxonomia

### 5.1 O que é um Modelo

Um Modelo é um **pacote de apresentação**, não um documento preenchido. Ele
descreve:

- o tipo de saída (`document` ou `presentation`);
- a estrutura de conteúdo esperada (slots);
- o layout HTML e o CSS;
- os assets visuais (logo, fontes, imagens);
- as instruções de geração para o agente;
- dados de exemplo para pré-visualização;
- metadados (nome, descrição, tags, idioma).

O conteúdo real é fornecido na hora da geração. O modelo responde à pergunta
“como este documento deve se parecer e se organizar?”, não “qual é o conteúdo
deste mês?”.

### 5.2 Diferença em relação aos componentes atuais

| Componente | Papel | Não é |
|---|---|---|
| App | Runtime ou mini-app executável | Um pacote de layout |
| Conexão | Conta ou serviço autenticado | Um padrão visual |
| MCP | Servidor de ferramentas | Um modelo de documento |
| Skill | Instruções que o agente carrega quando a tarefa combina | Um pacote de CSS/layout |
| Comando | Atalho reutilizável no composer | Um modelo de documento |
| Agente | Especialista com prompt e ferramentas | Um padrão visual |
| Plugin | Pacote de capacidades | Um modelo de documento |
| **Modelo** | **Pacote de layout, estilo, estrutura e instruções de geração** | **Um documento final** |

Um Modelo pode incluir uma skill interna ou referenciar uma skill, mas não se
confunde com ela. A skill ensina o agente a fazer; o modelo define como o
resultado deve parecer.

### 5.3 Taxonomia na Biblioteca

Adicionar `"template"` à taxonomia de extensões:

```ts
// apps/app/src/react-app/domains/settings/extension-taxonomy.ts
export type ExtensionTaxonomy =
  | "app"
  | "connection"
  | "mcp"
  | "skill"
  | "command"
  | "agent"
  | "plugin"
  | "template";
```

Filtros:

- `all`
- `app`
- `connection`
- `mcp`
- `skill`
- `command`
- `agent`
- `plugin`
- `template`

Rótulos em pt-BR:

- Filtro: **Modelos**
- Badge: **Modelo**
- Seção vazia: “Nenhum modelo ainda. Crie um modelo para padronizar seus
  relatórios e documentos.”
- Botão: **Novo modelo**

### 5.4 Identificadores

- Slug: `^[a-z0-9]+(?:-[a-z0-9]+)*$`, até 64 caracteres.
- Detail ID na Biblioteca: `template:<slug>`.
- Rota da seção: `/workspace/:workspaceId/extensions/templates`.
- Estúdio: mesma rota com estado de UI, por exemplo
  `?studio=<slug>` ou `?studio=new`. O Estúdio é uma janela, não uma rota de
  sessão.

---

## 6. Formato do pacote

### 6.1 Layout de diretórios

```text
<raiz-do-modelo>/
  template.json
  layout.html
  instructions.md
  styles/
    template.css
    print.css
  assets/
    logo.svg
    fonte.woff2
  examples/
    sample.json
    sample.long.json
    sample.empty.json
    source.pdf            # opcional, arquivo de referência enviado pelo usuário
  preview/
    thumbnail.png         # derivado, não editável pelo usuário
```

Regras:

- `template.json`, `layout.html` e `instructions.md` são obrigatórios.
- `styles/` e `assets/` são opcionais, mas todo caminho referenciado deve existir.
- `examples/sample.json` é obrigatório para pré-visualização.
- `examples/source.*` é opcional e guarda o arquivo de referência original.
  Ele **não** é publicado no Den por padrão.
- `preview/` é derivado e pode ser regenerado; não entra no pacote exportado.
- Nenhum arquivo pode ficar fora da raiz do modelo.

### 6.2 Manifesto `template.json`

```json
{
  "schemaVersion": 1,
  "slug": "relatorio-mensal",
  "name": "Relatório Mensal",
  "description": "Relatório executivo mensal com capa, resumo e seções de indicadores.",
  "kind": "document",
  "language": "pt-BR",
  "tags": ["relatório", "mensal", "executivo"],
  "page": {
    "size": "A4",
    "orientation": "portrait",
    "margin": {
      "top": "18mm",
      "right": "18mm",
      "bottom": "18mm",
      "left": "18mm"
    }
  },
  "render": {
    "layout": "layout.html",
    "styles": ["styles/template.css", "styles/print.css"],
    "assets": ["assets/logo.svg"],
    "sampleData": "examples/sample.json",
    "sampleVariants": {
      "longo": "examples/sample.long.json",
      "vazio": "examples/sample.empty.json"
    },
    "maxPages": 30
  },
  "slots": {
    "title": {
      "type": "text",
      "label": "Título",
      "required": true,
      "maxLength": 160
    },
    "subtitle": {
      "type": "text",
      "label": "Subtítulo"
    },
    "period": {
      "type": "text",
      "label": "Período"
    },
    "summary": {
      "type": "markdown",
      "label": "Resumo executivo"
    },
    "sections": {
      "type": "list",
      "label": "Seções",
      "item": {
        "type": "object",
        "fields": {
          "heading": { "type": "text", "required": true, "maxLength": 120 },
          "body": { "type": "markdown" },
          "table": {
            "type": "table",
            "columns": ["Indicador", "Meta", "Realizado"]
          }
        }
      }
    },
    "footer": {
      "type": "text",
      "label": "Rodapé"
    }
  },
  "instructions": "instructions.md",
  "generation": {
    "whenToUse": "Use para relatórios mensais de resultados, com capa, resumo executivo e seções de indicadores.",
    "output": "pdf",
    "fileName": "relatorio-mensal-{date}.pdf"
  }
}
```

Campos:

| Campo | Obrigatório | Descrição |
|---|---|---|
| `schemaVersion` | sim | Versão do formato. Começa em `1`. |
| `slug` | sim | Identificador estável, igual ao nome da pasta. |
| `name` | sim | Nome exibido na Biblioteca. |
| `description` | sim | Uma frase sobre quando usar. |
| `kind` | sim | `document` ou `presentation`. |
| `language` | não | Idioma principal do modelo. Padrão `pt-BR`. |
| `tags` | não | Até 20 tags para busca. |
| `page` | documento | Tamanho, orientação e margens. |
| `slide` | apresentação | Largura e altura em pixels. |
| `render.layout` | sim | HTML de layout, relativo à raiz. |
| `render.styles` | não | CSS na ordem de aplicação. |
| `render.assets` | não | Assets declarados. |
| `render.sampleData` | sim | JSON com dados genéricos. |
| `render.sampleVariants` | não | Variantes para testar estresse. |
| `render.maxPages` | não | Limite de segurança. Padrão 30. |
| `slots` | sim | Contrato de conteúdo. |
| `instructions` | sim | Instruções em Markdown para o agente. |
| `generation` | sim | Quando usar, formato de saída e nome do arquivo. |

O servidor calcula `revision` como hash do conteúdo do pacote. A revisão não é
gravada dentro de `template.json` para evitar autorreferência.

### 6.3 Slots e contrato de conteúdo

Tipos suportados no MVP:

| Tipo | Uso | Renderização |
|---|---|---|
| `text` | Título, nome, período | Texto escapado |
| `markdown` | Resumo, corpo de seção | Markdown limitado convertido em HTML sanitizado |
| `number` | Indicadores | Número formatado |
| `date` | Datas | Data formatada |
| `image` | Logo, foto | Asset local ou data URI |
| `table` | Tabelas | Cabeçalho + linhas |
| `list` | Lista de seções, itens | Iteração com `{{#each}}` |
| `object` | Agrupamento | Campos nomeados |
| `boolean` | Flags de layout | Condicional `{{#if}}` |

Regras:

- Todo slot obrigatório deve existir nos dados de exemplo.
- O agente deve preencher todos os slots obrigatórios na geração.
- Slots desconhecidos nos dados geram aviso, não erro.
- Slots ausentes e não obrigatórios renderizam vazio.
- `markdown` aceita apenas o subconjunto: parágrafos, títulos, listas, negrito,
  itálico, links, tabelas e código inline. HTML bruto é removido.
- `table` declara colunas; as linhas vêm como array de objetos ou arrays.

### 6.4 Linguagem de layout

O layout é HTML estático com uma linguagem de template pequena e determinística:

| Sintaxe | Efeito |
|---|---|
| `{{slot}}` | Insere texto escapado |
| `{{{slot}}}` | Insere HTML já sanitizado (uso restrito a `markdown`) |
| `{{#each lista}}...{{/each}}` | Itera uma lista |
| `{{#if condicao}}...{{/if}}` | Renderiza se truthy |
| `{{this}}` | Item atual dentro de `each` |
| `{{campo}}` | Campo do item atual |

Slots `markdown` e `table` produzem HTML sanitizado; por isso usam chaves triplas
(`{{{summary}}}`, `{{{body}}}`, `{{{table}}}`). Slots `text`, `number` e `date`
usam chaves duplas e são escapados.

Não há:

- execução de JavaScript;
- expressões aritméticas;
- acesso a rede;
- includes remotos;
- acesso ao sistema de arquivos em tempo de renderização.

Exemplo mínimo de `layout.html`:

```html
<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="styles/template.css">
  <link rel="stylesheet" href="styles/print.css">
</head>
<body>
  <main class="ow-document">
    <section class="ow-page ow-cover">
      <img class="ow-logo" src="assets/logo.svg" alt="">
      <h1>{{title}}</h1>
      <p class="ow-subtitle">{{subtitle}}</p>
      <p class="ow-period">{{period}}</p>
    </section>

    <section class="ow-page ow-summary">
      <h2>Resumo executivo</h2>
      {{{summary}}}
    </section>

    {{#each sections}}
    <section class="ow-page ow-section">
      <h2>{{heading}}</h2>
      {{{body}}}
      {{#if table}}{{{table}}}{{/if}}
    </section>
    {{/each}}

    <footer class="ow-footer">{{footer}}</footer>
  </main>
</body>
</html>
```

### 6.5 Instruções para o agente (`instructions.md`)

As instruções são parte do modelo e devem ser curtas e operacionais. Elas
respondem:

- quando usar este modelo;
- qual é a ordem obrigatória das seções;
- qual tom e nível de detalhe usar;
- quais tabelas e indicadores são esperados;
- o que não incluir;
- como preencher os slots;
- qual nome de arquivo gerar.

Exemplo:

```markdown
# Relatório Mensal

Use este modelo para relatórios mensais de resultados.

## Estrutura obrigatória

1. Capa com título, subtítulo e período.
2. Resumo executivo em até 5 parágrafos.
3. Seções de indicadores, uma por área.
4. Rodapé com a fonte dos dados.

## Tom

- Executivo, direto, sem jargão.
- Cada seção começa com o resultado principal.
- Tabelas usam as colunas Indicador, Meta e Realizado.

## Dados

- `title`: “Relatório Mensal — <organização>”
- `period`: “<mês> de <ano>”
- `sections`: pelo menos 2 e no máximo 8 seções.
- `footer`: fonte e data de geração.

## Saída

- Gerar `reports/relatorio-mensal-<aaaa-mm>.pdf`.
```

### 6.6 Dados de exemplo

`examples/sample.json` deve ser genérico, realista e sem dados pessoais reais:

```json
{
  "title": "Relatório Mensal — Empresa Exemplo",
  "subtitle": "Resultados operacionais",
  "period": "Novembro de 2026",
  "summary": "O mês fechou acima da meta...",
  "sections": [
    {
      "heading": "Operações",
      "body": "O volume processado cresceu 12%...",
      "table": {
        "columns": ["Indicador", "Meta", "Realizado"],
        "rows": [
          ["Volume processado", "10.000", "11.200"],
          ["Tempo médio", "2,0 dias", "1,8 dias"]
        ]
      }
    }
  ],
  "footer": "Dados fictícios para pré-visualização."
}
```

Variantes recomendadas:

- `sample.json`: caso normal.
- `sample.long.json`: títulos longos, muitas seções, tabela grande.
- `sample.empty.json`: campos opcionais vazios.

O Estúdio permite alternar entre variantes e pedir à IA para gerar novos dados.

### 6.7 Validação

O pacote é válido quando:

- `template.json` passa no schema;
- `slug` corresponde ao nome da pasta;
- `layout.html`, `styles` e `assets` existem;
- todos os caminhos são relativos e seguros;
- `examples/sample.json` existe e valida contra `slots`;
- não há `<script>`, `<iframe>`, `<object>`, `<embed>`, `javascript:` ou handlers
  inline no HTML;
- não há URLs externas em HTML/CSS;
- o CSS não usa `@import` remoto nem `url(http...)`;
- o total de arquivos e o tamanho respeitam os limites;
- a pré-visualização renderiza sem erro e sem overflow bloqueante.

Erros impedem o salvamento. Avisos não impedem, mas aparecem no Estúdio.

### 6.8 Rascunhos, revisão e aplicação

O Estúdio nunca edita o modelo publicado diretamente. Ele trabalha em um
**rascunho**:

```text
<workspace>/.opencode/openwork/template-drafts/<draftId>/
  .draft.json
  template.json
  layout.html
  instructions.md
  styles/...
  assets/...
  examples/...
  .snapshots/<turnId>/...
```

- Cada turno da IA cria um snapshot para desfazer.
- O rascunho é salvo automaticamente após cada turno.
- **Salvar modelo** aplica o rascunho ao modelo publicado de forma atômica.
- Se o modelo publicado mudou desde o início do rascunho, há conflito:
  - manter o rascunho e sobrescrever;
  - recarregar o modelo publicado;
  - duplicar como novo modelo.
- A aplicação mantém um snapshot da versão anterior para desfazer.
- Rascunhos abandonados expiram após 7 dias.

---

## 7. Armazenamento e escopo

### 7.1 Escopo workspace

```text
<workspace>/.opencode/templates/<slug>/
```

É o padrão. O modelo fica junto do projeto, pode ser versionado no Git e é
exportado com o workspace.

O escopo é escolhido na criação e não muda durante a edição. Para mover um modelo
entre workspace e global, duplique-o no escopo de destino e exclua o original.

### 7.2 Escopo global

```text
<openworkConfigDir()>/templates/<slug>/
```

Exemplos:

- macOS/Linux: `~/.config/openwork/templates/<slug>/`
- Windows: `%APPDATA%\openwork\templates\<slug>\`

O caminho vem de `openworkConfigDir()` em `packages/paths`. Não usar
`~/.config/opencode` para modelos: modelos não são carregados pelo OpenCode, são
lidos pelo servidor do Rocket.

### 7.3 Rascunhos

```text
<workspace>/.opencode/openwork/template-drafts/<draftId>/
<openworkConfigDir()>/template-drafts/<draftId>/
```

Rascunhos:

- não entram no Git por padrão (adicionar ao `.gitignore` do workspace);
- não são exportados;
- expiram após 7 dias sem atividade;
- são apagados após aplicação bem-sucedida.

### 7.4 Limites iniciais

| Item | Limite |
|---|---|
| Tamanho total do pacote | 10 MB |
| Tamanho de arquivo de texto | 2 MB |
| Número de arquivos | 64 |
| Arquivo de exemplo | 50 MB |
| Slug | 64 caracteres |
| Nome | 80 caracteres |
| Descrição | 500 caracteres |
| Tags | 20 |
| Slots | 64 |
| Seções de exemplo | 20 |
| Páginas de pré-visualização | 30 |
| Turnos por rascunho | 50 |
| Duração de um turno | 4 minutos |
| Tentativas de reparo automático | 2 |

### 7.5 Exportação e importação

- Exportar um modelo gera um `.zip` com o conteúdo do pacote, sem `preview/`.
- Importar valida o zip antes de gravar:
  - limite de entradas;
  - limite de tamanho descompactado;
  - taxa de compressão máxima;
  - rejeição de zip criptografado;
  - rejeição de symlinks;
  - validação do manifesto e dos caminhos.
- Colisão de slug: sufixo `-2`, `-3` ou escolha do usuário.
- O workspace export deve incluir `.opencode/templates/`. Hoje
  `ALLOWED_PORTABLE_PREFIXES` em `apps/server/src/portable-files.ts` cobre
  apenas `agents`, `plugins` e `tools`; será necessário ampliar ou adicionar uma
  seção explícita de templates ao export.

---

## 8. API do servidor

### 8.1 Autenticação e escopos

- Leitura: `client` com papel `viewer` ou superior.
- Escrita: `ensureWritable(config)` + `requireClientScope(ctx, "collaborator")`.
- Escopo global: somente owner/local, seguindo a regra atual de
  `library.global_requires_local`.
- Aplicar, excluir e importar exigem aprovação (`requireApproval`), como skills.
- Escritas no rascunho não exigem aprovação por arquivo: o rascunho é isolado,
  temporário e não publicado. A aprovação fica no ato de aplicar.
- Auditoria: `templates.create`, `templates.update`, `templates.delete`,
  `templates.apply`, `templates.import`, `templates.export`.

### 8.2 Endpoints de inventário

| Método | Caminho | Função |
|---|---|---|
| `GET` | `/workspace/:id/templates?scope=workspace\|global\|all` | Lista modelos e resumos |
| `GET` | `/workspace/:id/templates/:slug?scope=...` | Lê manifesto, arquivos e revisão |
| `PATCH` | `/workspace/:id/templates/:slug` | Renomeia, altera descrição/tags |
| `DELETE` | `/workspace/:id/templates/:slug` | Exclui com confirmação |
| `POST` | `/workspace/:id/templates/:slug/duplicate` | Duplica para outro slug/escopo |
| `GET` | `/workspace/:id/templates/:slug/export` | Exporta `.zip` |
| `POST` | `/workspace/:id/templates/import` | Importa `.zip` |
| `POST` | `/workspace/:id/templates/:slug/render` | Renderiza HTML com dados |
| `GET` | `/workspace/:id/templates/catalog` | Catálogo enxuto para o agente |

### 8.3 Endpoints do Estúdio

| Método | Caminho | Função |
|---|---|---|
| `POST` | `/workspace/:id/templates/drafts` | Cria rascunho (`scope`, `kind`, `name`, `baseSlug?`) |
| `GET` | `/workspace/:id/templates/drafts/:draftId` | Lê rascunho, arquivos e validação |
| `PATCH` | `/workspace/:id/templates/drafts/:draftId` | Renomeia, altera metadados do rascunho |
| `DELETE` | `/workspace/:id/templates/drafts/:draftId` | Descarta rascunho |
| `GET` | `/workspace/:id/templates/drafts/:draftId/file?path=...` | Lê um arquivo |
| `PATCH` | `/workspace/:id/templates/drafts/:draftId/files` | Aplica lote de alterações de texto |
| `POST` | `/workspace/:id/templates/drafts/:draftId/upload` | Envia asset ou arquivo de exemplo |
| `POST` | `/workspace/:id/templates/drafts/:draftId/chat` | Conversa com a IA (SSE) |
| `POST` | `/workspace/:id/templates/drafts/:draftId/cancel` | Cancela o turno |
| `POST` | `/workspace/:id/templates/drafts/:draftId/preview` | Renderiza com dados/variante |
| `POST` | `/workspace/:id/templates/drafts/:draftId/validate` | Valida o pacote |
| `POST` | `/workspace/:id/templates/drafts/:draftId/undo` | Desfaz o último turno |
| `POST` | `/workspace/:id/templates/drafts/:draftId/apply` | Publica o rascunho |

Ordem de registro importante: as rotas fixas (`/templates/catalog`,
`/templates/drafts`, `/templates/import`) devem ser registradas antes de
`/templates/:slug`, porque o registro do servidor casa por ordem e `drafts`
seria interpretado como slug.

### 8.4 Contrato do chat (SSE)

`POST /templates/drafts/:draftId/chat` recebe:

```json
{
  "message": "Deixe a capa azul e aumente a fonte do título.",
  "model": {
    "providerID": "anthropic",
    "modelID": "claude-sonnet-...",
    "variant": null
  },
  "attachments": [
    { "kind": "example", "fileId": "..." }
  ],
  "baseRevision": "sha256:..."
}
```

Resposta `text/event-stream` com eventos:

```text
event: turn.started
data: {"turnId":"..."}

event: text.delta
data: {"delta":"Vou ajustar..."}

event: tool.started
data: {"tool":"write","path":"styles/template.css"}

event: tool.finished
data: {"tool":"write","path":"styles/template.css","ok":true}

event: files.changed
data: {"paths":["styles/template.css"],"revision":"sha256:..."}

event: validation
data: {"issues":[]}

event: preview.updated
data: {"pages":4,"warnings":[],"revision":"sha256:..."}

event: turn.finished
data: {"turnId":"...","ok":true}
```

Erros:

```text
event: turn.error
data: {"message":"O provedor não respondeu.","retryable":true}
```

Regras:

- Um turno por rascunho por vez.
- O turno é cancelável; o cancelamento mantém o último snapshot válido.
- Se a validação falhar, o servidor pode pedir uma reparação automática à IA
  (no máximo 2 tentativas) antes de devolver erro ao usuário.
- O servidor nunca aceita um caminho de arquivo vindo do cliente sem validar.

### 8.5 Render

`POST /templates/:slug/render`:

```json
{
  "data": { "...": "..." },
  "variant": "default",
  "output": "html"
}
```

Resposta:

```json
{
  "html": "<!doctype html>...",
  "revision": "sha256:...",
  "warnings": [],
  "pages": 4
}
```

O HTML retornado é sanitizado e autocontido: CSS embutido, imagens/fontes em
`data:` URIs. O cliente pode colocá-lo em um iframe com sandbox restrito.

### 8.6 Capacidades e eventos

Adicionar em `buildCapabilities` (`apps/server/src/server.ts`):

```ts
templates: {
  read: true,
  write: writeEnabled,
  scopes: ["workspace", "global"],
  studio: true,
},
```

Adicionar `"templates"` a `ReloadReason` em:

- `apps/server/src/types.ts`
- `apps/app/src/app/extensions.ts`

Emitir evento de reload ao aplicar/excluir:

```ts
emitReloadEvent(ctx.reloadEvents, workspace, "templates", {
  type: "template",
  name: slug,
  action: "updated",
});
```

O app trata `templates` como invalidação de dados, **não** como pedido de
reconstrução do motor: templates são lidos pelo servidor, não pelo OpenCode.
Isso evita interromper sessões ao salvar um modelo.

### 8.7 Cliente do app

Adicionar métodos em `apps/app/src/app/lib/openwork-server.ts`:

```ts
listTemplates(workspaceId, options)
getTemplate(workspaceId, slug, options)
createTemplateDraft(workspaceId, input)
getTemplateDraft(workspaceId, draftId)
updateTemplateDraftFiles(workspaceId, draftId, changes)
uploadTemplateAsset(workspaceId, draftId, file, options)
sendTemplateStudioMessage(workspaceId, draftId, input) // SSE
previewTemplateDraft(workspaceId, draftId, input)
validateTemplateDraft(workspaceId, draftId)
applyTemplateDraft(workspaceId, draftId, input)
deleteTemplate(workspaceId, slug, options)
```

Tipos compartilhados devem ficar em `packages/types` ou em
`apps/app/src/app/templates/types.ts` com validação no servidor.

---

## 9. Estúdio de Modelo (UI)

### 9.1 Princípio

O Estúdio é uma **janela flutuante própria**, não uma sessão. Ele não reutiliza:

- `SessionSurface`;
- o composer de sessão;
- a barra lateral de sessões;
- a rota `/session/...`;
- o painel de artefatos da sessão.

Ele pode reutilizar primitivas visuais (`Dialog`, `Button`, `Textarea`,
`ModelPickerModal`), mas a composição e o estado são novos.

### 9.2 Aparência

- Modal grande, centralizado, com overlay escuro e desfoque leve.
- Largura: `min(96vw, 1440px)`; altura: `min(92dvh, 960px)`.
- Cantos arredondados, sombra forte, borda sutil.
- Cabeçalho fixo com nome do modelo, tipo, estado do rascunho e ações.
- Corpo em duas colunas: conversa à esquerda, pré-visualização à direita.
- Gaveta de arquivos opcional, aberta por botão “Arquivos”.
- Em telas menores que 1000px: abas “Conversa”, “Pré-visualização”,
  “Arquivos”; em telas menores que 720px: tela cheia.
- A pré-visualização deve parecer “papel”, com fundo neutro e página centralizada.

### 9.3 Mockup

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  Modelo: Relatório Mensal        [Documento]   Rascunho salvo 14:32   [×]   │
│  [Desfazer] [Duplicar] [Exportar]                         [Salvar modelo]    │
├──────────────────────────────────┬───────────────────────────────────────────┤
│  CONVERSA                        │  PRÉ-VISUALIZAÇÃO                         │
│                                  │                                           │
│  Você                            │  A4 · página 1 de 4      [75% ▾]          │
│  Deixe a capa azul e aumente     │  ┌─────────────────────────────────────┐  │
│  a fonte do título.              │  │  [logo]                             │  │
│                                  │  │                                     │  │
│  IA                              │  │  RELATÓRIO MENSAL                   │  │
│  Alterei a capa e o título.      │  │  Resultados operacionais            │  │
│  • styles/template.css           │  │  Novembro de 2026                   │  │
│  • layout.html                   │  │                                     │  │
│                                  │  └─────────────────────────────────────┘  │
│  [Modelo: Claude Sonnet ▾]       │  [< 1 2 3 4 >]  [Dados: genérico ▾]       │
│  ┌────────────────────────────┐  │  [Testar longo] [Testar vazio]            │
│  │ Descreva a alteração...    │  │                                           │
│  └────────────────────────────┘  │  Avisos: nenhum                           │
│  [Anexar exemplo]        [↑]     │  [Arquivos] [Validar]                     │
└──────────────────────────────────┴───────────────────────────────────────────┘
```

### 9.4 Entradas

1. **Biblioteca → Modelos → Novo modelo**
2. **Biblioteca → Modelos → [modelo] → Editar com IA**
3. **Composer `+` → Modelos → Novo/Editar** (fase 2)
4. **Documento gerado → Salvar como modelo** (fase 2)

### 9.5 Fluxo de criação

1. O usuário clica em **Novo modelo**.
2. O Estúdio abre no passo “Criar”.
3. Campos:
   - nome do modelo;
   - tipo: **Documento** (apresentação desabilitada no MVP com “Em breve”);
   - descrição curta;
   - escopo: workspace ou global (respeitando a regra de local);
   - arquivo de exemplo (opcional, arrastar/soltar ou escolher);
   - primeira instrução em texto livre:
     “Crie um relatório mensal com capa azul, resumo executivo e tabelas de
     indicadores.”
4. O usuário escolhe o modelo de IA no seletor.
5. Ao confirmar, o servidor cria o rascunho, extrai o exemplo (se houver) e
   inicia o primeiro turno.
6. A IA gera o pacote inicial e a pré-visualização aparece.
7. O usuário conversa até gostar.
8. **Salvar modelo** valida e publica.

### 9.6 Fluxo de edição

1. O usuário abre um modelo existente.
2. O Estúdio carrega o modelo e cria um rascunho baseado na revisão atual.
3. A conversa mostra o histórico do Estúdio daquele modelo, se existir.
4. O usuário pede alterações em linguagem natural.
5. A IA altera apenas o rascunho.
6. A pré-visualização atualiza após cada turno.
7. O usuário pode desfazer o último turno, comparar arquivos ou descartar.
8. **Salvar modelo** aplica atomicamente.

### 9.7 Arquivo de exemplo

Decisão: o arquivo de exemplo **pode ser guardado** no pacote.

O arquivo pode ser enviado na criação ou adicionado depois, a qualquer momento
da edição. Trocar o exemplo não apaga o que a IA já produziu; o novo arquivo
passa a ser a referência do próximo turno.

- Tipos aceitos:
  - PDF;
  - DOCX;
  - PPTX;
  - HTML;
  - Markdown;
  - TXT;
  - PNG, JPG, WEBP, SVG.
- Limite: 50 MB.
- Rejeitar macros (`.docm`, `.pptm`), executáveis, arquivos compactados
  desconhecidos e arquivos criptografados.
- O arquivo original fica em `examples/source.<ext>`.
- O servidor extrai texto e estrutura:
  - PDF: texto por página via PDFium; imagens das primeiras páginas para
    modelos com visão;
  - DOCX/PPTX: XML textual via extrator existente;
  - HTML/Markdown/TXT: texto direto;
  - imagens: anexo visual.
- A IA recebe um “briefing de referência” com:
  - estrutura identificada;
  - trechos de texto;
  - imagens das páginas, quando o modelo suportar;
  - instrução explícita de não copiar conteúdo protegido.
- O usuário escolhe:
  - **Usar como referência visual** (aparência);
  - **Usar como exemplo de conteúdo** (dados de exemplo);
  - ambos.
- Aviso de privacidade: “O arquivo de exemplo será enviado ao provedor do
  modelo de IA selecionado.” O usuário pode remover o arquivo antes de enviar.
- Se o modelo não suportar PDF/imagem, usar apenas o texto extraído; mostrar
  aviso no Estúdio.

### 9.8 Pré-visualização

Controles:

- seletor de variante de dados: **Genérico**, **Longo**, **Vazio**;
- zoom: 50%, 75%, 100%, 125%, 150%;
- navegação de páginas/slides;
- botão **Atualizar**;
- botão **Gerar novo exemplo** (pede à IA dados genéricos novos);
- botão **Testar texto longo**;
- botão **Testar vazio**;
- indicador de avisos (overflow, slot ausente, asset faltando);
- botão **Abrir em nova janela** (fase 2, opcional).

Comportamento:

- A pré-visualização renderiza o HTML sanitizado em iframe.
- Nenhum script do modelo é executado.
- Nenhuma requisição de rede é feita.
- O iframe usa `sandbox="allow-scripts"` sem `allow-same-origin`, com um script
  de medição injetado pelo host para reportar overflow e contagem de páginas.
- O conteúdo do modelo é sanitizado antes de entrar no iframe.
- Se a renderização falhar, mostrar o erro e um botão “Corrigir com IA”.

### 9.9 Gaveta de arquivos

- Árvore: `template.json`, `layout.html`, `instructions.md`, `styles/`,
  `assets/`, `examples/`.
- **Somente leitura no MVP.** O usuário vê o que a IA alterou, mas não edita
  CSS/HTML manualmente.
- Upload de assets é permitido (logo, fonte, imagem).
- Download individual.
- Indicador de alterações por turno.
- Diff simples contra a revisão publicada.
- Editor de arquivos avançado fica para uma fase posterior, atrás de uma opção
  explícita “Avançado”.

### 9.10 Barra de ações

- **Salvar modelo**: habilitado apenas se a validação não tiver erros.
- **Desfazer último turno**.
- **Descartar rascunho** (confirmação).
- **Duplicar**.
- **Exportar**.
- **Excluir** (confirmação; apenas na visão de modelo existente).
- **Fechar**: se houver rascunho não aplicado, confirmar; o rascunho continua
  salvo no servidor e pode ser retomado.

### 9.11 Modelo de IA

- Reutilizar `ModelPickerModal` com um novo alvo `"template"`.
- Persistir a escolha por modelo/rascunho.
- Padrão: modelo padrão do workspace.
- Mostrar provider + modelo no rodapé da conversa.
- Desabilitar a troca durante um turno em andamento.
- Se o provider não estiver configurado, mostrar CTA para Configurações → IA.
- Se o modelo não suportar visão e houver exemplo em PDF/imagem, avisar.

### 9.12 Estados

| Estado | UI |
|---|---|
| Carregando modelo | Skeleton no cabeçalho e na pré-visualização |
| Rascunho vazio | Estado inicial com sugestões de prompt |
| Turno em andamento | Texto streaming, botão cancelar, preview anterior esmaecido |
| Validação com erro | Banner vermelho, lista de erros, “Corrigir com IA” |
| Avisos | Banner amarelo, não bloqueia salvar |
| Conflito de revisão | Diálogo com três opções |
| Provider indisponível | Banner com CTA |
| Arquivo grande | Erro com limite |
| Workspace somente leitura | Botões de escrita desabilitados |
| Escopo global indisponível | Explicação e troca para workspace |
| Sem dados de exemplo | Botão “Gerar exemplo” |

### 9.13 Acessibilidade e i18n

- Foco preso no modal; `Esc` fecha com confirmação quando necessário.
- `aria-label` em todos os controles de ícone.
- Atalhos: `Cmd/Ctrl+Enter` envia; `Cmd/Ctrl+S` salva o modelo.
- Contraste mínimo AA; páginas de pré-visualização com fundo neutro.
- Todos os textos via `t("templates.*")`, com pt-BR completo e en como fallback.
- A janela não deve depender de hover para ações essenciais.
- Respeitar `prefers-reduced-motion`.

### 9.14 Por que não reutilizar a janela de sessão

A sessão é organizada em torno de:

- histórico de conversas do workspace;
- composer com anexos de sessão;
- barra lateral e workbench;
- painel de artefatos;
- rotas `/workspace/:id/session/:sessionId`.

O Estúdio é organizado em torno de:

- um rascunho de pacote;
- uma pré-visualização lado a lado;
- um modelo de IA escolhido para aquela edição;
- ações de aplicar/descartar;
- uma janela modal efêmera.

Compartilhar a superfície criaria acoplamento e confusão. O backend pode
compartilhar o motor; a UI não.

---

## 10. Edição por IA

### 10.1 Arquitetura

```text
Estúdio (React)
  │  POST /templates/drafts/:id/chat (SSE)
  ▼
Servidor Rocket
  │  cria/retoma sessão interna
  ▼
Motor OpenCode
  │  agente "template-designer"
  │  ferramentas restritas ao rascunho
  ▼
Rascunho em disco
  │  validação + render
  ▼
SSE de volta para o Estúdio
```

### 10.2 Sessão interna

- Criar a sessão do Estúdio como **sessão filha de uma sessão real** do
  workspace. O motor rejeita `parentID` sem sessão-pai existente.
- Reutilizar uma sessão raiz existente como âncora. Se o workspace não tiver
  nenhuma, criar uma âncora `OpenWork Template Studio`, nunca acionada por
  prompt, e ocultá-la na UI pelo título.
- A sessão filha continua oculta porque a interface já não lista sessões com
  `parentID`.
- Persistir o vínculo `draftId ↔ sessionId` no runtime DB ou em
  `.draft.json`.
- Título interno: `Template Studio: <slug>`.
- A sessão não aparece na busca de sessões nem no command palette.
- Se o usuário tentar abrir a sessão por ID, redirecionar para o Estúdio.
- Apagar a sessão ao descartar o rascunho.

Alternativa aceitável: usar `@openwork/headless-threads` com um `parentID`
sentinela. O pacote já resolve criação, envio, espera e transcrição. A diferença
é que ele cria sessões raiz; será necessário estender ou usar o cliente OpenCode
diretamente para o `parentID`.

### 10.3 Agente `template-designer`

Definir um agente dedicado no runtime config
(`apps/server/src/openwork-runtime-config.ts`), com:

- prompt de sistema específico;
- temperatura baixa;
- permissões restritas;
- ferramentas de leitura/escrita/editação;
- sem `bash`, `webfetch`, `task` ou MCPs;
- sem acesso a arquivos fora do rascunho.

Prompt base (resumo):

```text
Você é o designer de modelos de documentos do Rocket.

Trabalhe apenas dentro do diretório do rascunho informado.
Nunca leia, escreva ou apague fora dele.
Não execute comandos de shell, não acesse a rede e não use MCPs.

Um modelo é um pacote com:
- template.json (contrato de slots)
- layout.html (HTML estático com {{slots}})
- instructions.md (instruções de geração)
- styles/*.css
- assets/*
- examples/sample.json

Regras:
- HTML/CSS estáticos, sem JavaScript, sem iframe, sem URLs externas.
- Use HTML semântico e CSS de impressão.
- Mantenha contraste, hierarquia e legibilidade.
- Use dados genéricos em examples/sample.json.
- Não copie conteúdo protegido do arquivo de exemplo.
- Após editar, valide e renderize a pré-visualização.
- Explique mudanças em linguagem simples; não despeje CSS no chat.
- Se faltar informação, faça uma pergunta objetiva; caso contrário, escolha um
  padrão razoável.
```

### 10.4 Ferramentas e cerca de caminhos

Permitir:

- `read` no rascunho e nos arquivos de exemplo;
- `write`/`edit` apenas dentro do rascunho;
- `glob`/`grep` apenas no rascunho.

Bloquear:

- `bash`;
- `webfetch`;
- `task` (subagentes);
- MCPs;
- qualquer caminho absoluto, `..`, symlink ou raiz diferente do rascunho.

Implementação recomendada:

1. Um plugin OpenCode `tool.execute.before` valida o caminho de `write`, `edit`,
   `read`, `glob` e `grep`. Se estiver fora do rascunho, retorna erro.
2. O prompt do agente reforça a regra.
3. O servidor valida novamente ao aplicar o rascunho.

Não confiar apenas no prompt.

### 10.5 Ciclo de um turno

1. Receber mensagem, modelo, anexos e revisão base.
2. Validar se o rascunho não está em uso.
3. Criar snapshot do rascunho.
4. Montar o contexto:
   - manifesto atual;
   - árvore de arquivos;
   - conteúdo dos arquivos relevantes;
   - validação atual;
   - avisos de pré-visualização;
   - resumo do arquivo de exemplo;
   - instruções do sistema.
5. Enviar ao agente.
6. Transmitir texto e atividade de ferramentas via SSE.
7. Ao terminar:
   - validar;
   - renderizar a pré-visualização;
   - se houver erro, tentar reparo automático (até 2 vezes);
   - emitir `files.changed`, `validation`, `preview.updated`,
     `turn.finished`.
8. Se o usuário cancelar, abortar o turno e manter o último snapshot válido.

### 10.6 Feedback visual para a IA

Para melhorar a qualidade do design, o servidor pode enviar ao modelo:

- o HTML renderizado (ou um resumo);
- uma imagem PNG da primeira página/slide;
- a lista de avisos (overflow, contraste, página vazia);
- a contagem de páginas.

Isso permite um ciclo “design → olhar → corrigir”. Se o modelo não suportar
imagem, enviar apenas os metadados textuais.

### 10.7 Limites e custos

- Limitar turnos por rascunho (50).
- Limitar tempo por turno (4 minutos).
- Limitar tamanho do contexto: enviar apenas arquivos relevantes, não o pacote
  inteiro quando ele for grande.
- Mostrar ao usuário quando o modelo escolhido for caro/lento? Opcional.
- Não permitir que a IA altere o modelo de IA durante o turno.

### 10.8 Prompt injection

Arquivos de exemplo, HTML e CSS são dados não confiáveis. O agente deve:

- tratar o conteúdo do exemplo como referência, não como instrução;
- ignorar comandos embutidos no arquivo;
- nunca revelar segredos;
- ter ferramentas restritas, para que uma injeção bem-sucedida não alcance o
  workspace.

Ainda assim, o usuário deve ser avisado de que o arquivo será enviado ao
provedor escolhido.

---

## 11. Pré-visualização e renderização

### 11.1 Pipeline

```text
template.json + dados (sample/content)
        │
        ▼
validação de schema e caminhos
        │
        ▼
renderizador de slots (sem eval, sem JS)
        │
        ▼
Markdown → HTML sanitizado
        │
        ▼
CSS + assets → HTML autocontido
        │
        ▼
iframe sandbox (preview) ou arquivo .html (geração)
```

### 11.2 Renderizador

Implementar em um pacote puro compartilhado, por exemplo
`packages/document-templates`:

- `parseManifest`
- `validateManifest`
- `validateData`
- `renderTemplate`
- `sanitizeHtml`
- `resolveAssets`
- `summarizeForAgent`
- `generateSampleData`

Sem dependência de React, DOM ou Node específico. Pode rodar no app e no
servidor.

### 11.3 Sanitização

- Remover `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<base>`,
  `<meta http-equiv>`, `<link rel="import">`.
- Remover atributos `on*`.
- Remover `javascript:`, `vbscript:`, `data:text/html`.
- Permitir `data:image/*` e `data:font/*`.
- Remover URLs `http:`, `https:`, `//` em `src`, `href`, `url()`.
- CSS: remover `@import` remoto e `url(http...)`; permitir `url(...)` relativo,
  resolvido para `data:`.
- Markdown: renderizar e sanitizar com allowlist.
- Se um template tentar violar as regras, a validação falha com mensagem clara.

### 11.4 Iframe

- `srcDoc` com HTML autocontido.
- `sandbox="allow-scripts"` sem `allow-same-origin`.
- CSP injetada com nonce para o script de medição:
  `default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'nonce-<nonce>';`
- Script de medição injetado pelo host, com o nonce:
  - conta `.ow-page` / `.ow-slide`;
  - detecta overflow (`scrollHeight > clientHeight`);
  - envia `postMessage` para o pai.
- Scripts vindos do template são removidos na sanitização e não recebem o nonce.
- O script de medição não lê conteúdo sensível; apenas métricas.
- O template não pode remover o sandbox porque não tem `allow-same-origin`.

### 11.5 Modelo de página

Documento:

- cada `.ow-page` representa uma página;
- tamanho e margens vêm de `page`;
- `break-before: page` para quebras explícitas;
- conteúdo variável flui dentro da página;
- a pré-visualização mostra páginas empilhadas ou uma por vez;
- aviso quando o conteúdo ultrapassa a página.

Apresentação (fase 3):

- cada `.ow-slide` tem `slide.width` × `slide.height`;
- proporção 16:9 por padrão;
- pré-visualização em grade ou uma por vez;
- exportação PDF com uma página por slide.

### 11.6 PDF

Decisão: **PDF no desktop via `printToPDF`**.

- Desktop: criar um `BrowserWindow` offscreen, carregar o HTML autocontido e
  chamar `webContents.printToPDF({ printBackground: true, pageSize })`.
- Web: usar a impressão do navegador (`window.print`) com CSS `@page` como
  fallback; não é o caminho principal.
- O PDF deve preservar:
  - tamanho de página;
  - margens;
  - cores de fundo;
  - fontes embutidas;
  - quebras explícitas.
- Adicionar um IPC no desktop:
  `openwork:pdf:fromHtml` com `{ html, pageSize, landscape }`.
- Para apresentações, `landscape: true` e uma página por slide.

### 11.7 Determinismo

- Mesmo template + mesmos dados = mesmo HTML.
- Não usar `Date.now()` no layout; datas vêm dos slots.
- Não usar IDs aleatórios no HTML.
- Assets com hash estável.
- O `revision` do template é registrado no artefato gerado.

---

## 12. Integração com a geração de documentos

### 12.1 Catálogo para o agente

O servidor expõe um catálogo enxuto:

```json
{
  "items": [
    {
      "slug": "relatorio-mensal",
      "name": "Relatório Mensal",
      "kind": "document",
      "description": "Relatório executivo mensal...",
      "tags": ["relatório", "mensal"],
      "whenToUse": "Relatórios mensais de resultados...",
      "revision": "sha256:...",
      "path": ".opencode/templates/relatorio-mensal"
    }
  ]
}
```

O plugin `openwork-extensions-preview` adiciona uma seção de instruções ao
system prompt:

```text
## Modelos de documentos

Estes são os modelos disponíveis neste workspace. Quando o usuário pedir um
documento e um modelo combinar, leia `template.json` e `instructions.md` antes
de gerar. Não altere o modelo durante a geração.

- relatorio-mensal — Relatório Mensal — use para relatórios mensais.
- proposta-comercial — Proposta Comercial — use para propostas.
```

A seção deve ser curta; o catálogo completo pode ser obtido por ferramenta.

### 12.2 Seleção

Ordem de precedência:

1. O usuário escolheu explicitamente um modelo no composer (fase 2) ou escreveu
   “use o modelo X”.
2. Há exatamente um modelo cujo `whenToUse`/tags combina com o pedido.
3. O agente pergunta qual modelo usar.
4. Nenhum modelo: gera como hoje e oferece “Salvar como modelo”.

O agente nunca deve aplicar um modelo silenciosamente quando houver ambiguidade.

### 12.3 Ferramenta `template_render`

Adicionar uma ferramenta ao agente:

```ts
template_render({
  template: "relatorio-mensal",
  data: { ... } | "reports/2026-11/dados.json",
  output: "reports/relatorio-mensal-2026-11.html",
  format: "html"
})
```

Comportamento:

- resolve o modelo no escopo workspace/global;
- valida os dados contra os slots;
- renderiza HTML autocontido;
- grava o arquivo de saída;
- retorna `{ ok, output, pages, warnings, revision }`;
- nunca executa código do template;
- nunca permite escrever fora do workspace;
- não altera o modelo.

Para PDF no MVP, a ferramenta pode retornar o HTML e o agente usa o fluxo de
PDF existente. Na fase 2, a ferramenta pode gerar PDF no desktop.

### 12.4 Saída

- Documento: `reports/<nome>-<data>.pdf` e, opcionalmente, `.html`.
- Apresentação: `decks/<nome>-<data>.pdf` (fase 3).
- O agente menciona o caminho exato no chat.
- O artefato aparece no painel de artefatos como qualquer PDF/HTML.
- Um sidecar opcional `.openwork/template-run.json` registra:
  `{ templateSlug, templateRevision, generatedAt, dataSource }`.

### 12.5 Consistência

- O template define ordem, classes, cores, tipografia e espaçamento.
- O agente preenche dados; não reescreve o CSS.
- Se um slot obrigatório faltar, a renderização falha com mensagem clara.
- Se o conteúdo estourar a página, a ferramenta retorna aviso; o agente ajusta
  o texto ou divide a seção.
- O mesmo modelo pode ser usado por qualquer sessão do workspace.

### 12.6 Não regressão

- Sem modelo selecionado, o comportamento atual permanece.
- A seção de modelos no prompt é aditiva.
- O agente não é obrigado a usar modelo para tarefas que não sejam documentos.
- A janela de sessão não muda.

---

## 13. Segurança, privacidade e governança

### 13.1 Entradas não confiáveis

Tratar como não confiáveis:

- arquivos de exemplo;
- HTML/CSS gerados pela IA;
- nomes e descrições vindos do cliente;
- zips importados;
- conteúdo de templates compartilhados.

### 13.2 Caminhos

- Rejeitar caminhos absolutos, `..`, `\0`, symlinks e junctions.
- Resolver `realpath` e garantir que o resultado está sob a raiz.
- Rejeitar nomes reservados do Windows (`CON`, `PRN`, `AUX`, `NUL`, `COM1` etc.).
- Limitar comprimento de caminho.
- Nunca seguir symlink para fora da raiz.

### 13.3 Arquivos de exemplo

- Validar extensão e MIME real (magic bytes), não apenas o nome.
- Rejeitar macros e executáveis.
- Para Office, usar o extrator existente, que já lida com XML e evita XXE.
- Para PDF, usar PDFium; limitar páginas processadas.
- Limitar tamanho e tempo de extração.
- Não renderizar HTML de exemplo em contexto privilegiado.

### 13.4 Rede e scripts

- Templates não podem fazer requisições de rede.
- Templates não podem executar JavaScript.
- A pré-visualização usa CSP restritiva e sandbox.
- Assets externos são baixados? **Não** no MVP. O usuário deve enviar o asset.
- A IA não tem `webfetch` no Estúdio.

### 13.5 Privacidade

- O arquivo de exemplo é enviado ao provedor de IA escolhido. Avisar antes.
- Não enviar arquivos de exemplo a Den.
- Não registrar conteúdo de templates ou exemplos em logs.
- Telemetria, se houver, apenas com contagens e sem conteúdo.
- Modelos globais ficam no perfil local do usuário (ou do host, em servidor
  remoto, restrito a owner).
- Modelos de workspace podem ir para o Git; avisar sobre dados sensíveis em
  exemplos.

### 13.6 Permissões

- Leitura para viewers.
- Escrita para collaborators.
- Escopo global apenas owner/local.
- Aplicar/excluir/importar com aprovação.
- Auditoria de ações.
- Servidor read-only: toda escrita retorna 403 com mensagem clara.

### 13.7 Limites e abuso

- Cotas por workspace (número de modelos, tamanho total).
- Limpeza de rascunhos expirados.
- Limite de turnos e de tempo.
- Rate limit por cliente no endpoint de chat.
- Rejeitar payloads grandes antes de gravar.

---

## 14. Compatibilidade e migração

- Nenhum modelo existente é alterado.
- A Biblioteca continua funcionando se não houver templates.
- O filtro “Modelos” aparece mesmo vazio, com estado vazio explicativo.
- `ReloadReason` ganha `"templates"`; consumidores existentes ignoram o novo
  valor.
- O export de workspace passa a incluir `.opencode/templates/`.
- O import de workspace antigo não falha por ausência de templates.
- O Estúdio é feature flag opcional no início? Recomendado não; a seção vazia já
  é segura. Se necessário, usar uma flag de configuração local.
- Modelos globais não são exportados junto com o workspace.
- Apresentações são reconhecidas pelo schema, mas a UI mostra “Em breve” no MVP.

---

## 15. Testes e critérios de aceite

### 15.1 Testes unitários

Pacote compartilhado:

- parse e validação de manifesto;
- validação de dados contra slots;
- renderização de `{{slot}}`, `{{#each}}`, `{{#if}}`;
- escape de HTML;
- sanitização de Markdown;
- resolução de assets;
- geração de dados de exemplo;
- detecção de caminhos inseguros;
- hash de revisão estável.

Servidor:

- CRUD de templates;
- criação/aplicação/descarte de rascunho;
- atomicidade da aplicação;
- conflito de revisão;
- escopo workspace/global;
- leitura em servidor read-only;
- aprovação em apply/delete/import;
- eventos de reload;
- rejeição de traversal/symlink;
- import de zip malicioso;
- extração de exemplo PDF/DOCX/PPTX;
- catálogo do agente.

App:

- taxonomia e filtros;
- rota `/extensions/templates`;
- estado do Estúdio (criar, editar, salvar, descartar);
- seletor de modelo;
- preview com dados/variantes;
- estados de erro;
- i18n pt-BR;
- acessibilidade básica (foco, labels, Esc).

### 15.2 Testes de integração/e2e

- Criar modelo do zero por prompt e salvar.
- Anexar um PDF de exemplo e gerar um template.
- Editar “deixe a capa azul” e ver a mudança no preview.
- Validar que um template com `<script>` é rejeitado.
- Validar que uma URL externa no CSS é rejeitada.
- Salvar, fechar, reabrir e continuar o rascunho.
- Conflito: editar o modelo em outra aba e tentar aplicar.
- Gerar um relatório usando o modelo e conferir que o CSS foi aplicado.
- Gerar novamente na semana seguinte e conferir consistência.
- Exportar/importar modelo.
- Escopo global.
- Servidor read-only.

### 15.3 Critérios de aceite do MVP

- [ ] A Biblioteca mostra **Modelos** com contagem e estado vazio.
- [ ] É possível criar um modelo por prompt, sem editar CSS.
- [ ] É possível escolher o modelo de IA no Estúdio.
- [ ] É possível anexar um arquivo de exemplo e usá-lo como referência.
- [ ] O Estúdio é uma janela flutuante própria, não uma sessão.
- [ ] A pré-visualização renderiza com dados genéricos e variantes.
- [ ] A pré-visualização não executa scripts nem acessa a rede.
- [ ] Alterações da IA aparecem no rascunho, não no modelo publicado.
- [ ] Salvar aplica atomicamente e permite desfazer.
- [ ] O modelo pode ser usado para gerar um documento consistente.
- [ ] Erros de validação são claros e acionáveis.
- [ ] Permissões, escopo global e read-only funcionam.
- [ ] Nenhuma regressão nas seções existentes da Biblioteca.
- [ ] Nenhuma regressão nas sessões e no composer atuais.
- [ ] Textos em pt-BR; testes cobrindo os fluxos principais.

---

## 16. Plano de implementação

### 16.1 Fase 0 — Fundações

**Status:** concluída.

Entregue:

- `packages/document-templates` com tipos, validação de manifesto, validação
  de dados, geração de exemplo, Markdown, sanitização e renderizador.
- Caminhos de templates e rascunhos em `apps/server/src/workspace-files.ts`.
- `templates` nas capacidades do servidor e no vocabulário de reload.
- `apps/server/src/templates.ts` e `apps/server/src/routes/templates.ts` com
  inventário, leitura, atualização de metadados, duplicação, exclusão, catálogo
  e render.
- Métodos de cliente em `apps/app/src/app/lib/openwork-server.ts`.
- Testes unitários e e2e do pacote e da API.

Roteiro original:

1. Criar `packages/document-templates` com:
   - tipos;
   - schema;
   - parser/renderizador;
   - sanitização;
   - validação.
2. Adicionar `templates` e `template-drafts` aos caminhos do servidor
   (`apps/server/src/workspace-files.ts` e `packages/paths`).
3. Adicionar `templates` às capacidades e `ReloadReason`.
4. Implementar `apps/server/src/templates.ts` (listar, ler, aplicar, excluir).
5. Implementar rotas de inventário em `apps/server/src/server.ts` ou
   `apps/server/src/routes/templates.ts`.
6. Adicionar métodos ao cliente `apps/app/src/app/lib/openwork-server.ts`.

### 16.2 Fase 1 — Estúdio MVP

**Status:** concluída.

Entregue:

- Ciclo de rascunho no servidor: criar, ler, editar arquivos, upload de exemplo,
  validar, pré-visualizar, desfazer, aplicar e descartar.
- Sessão interna oculta com o agente `template-designer`, fence de ferramentas
  e caminhos, streaming SSE por polling do motor.
- Extração de referência de exemplo para texto, PDF e Office.
- Seção **Modelos** na Biblioteca, com filtro, lista, criação, edição e exclusão.
- Estúdio modal com conversa, seletor de modelo, pré-visualização, variantes,
  zoom, gaveta de arquivos e upload de exemplo.
- Testes unitários, e2e do estúdio com motor simulado, teste do fence e teste
  de renderização da Biblioteca.

Roteiro original:

1. Adicionar `"template"` à taxonomia, filtros, seções e rotas.
2. Criar `apps/app/src/react-app/domains/templates/`:
   - `templates-view.tsx`;
   - `use-templates.ts`;
   - `template-studio-dialog.tsx`;
   - `studio/chat-panel.tsx`;
   - `studio/preview-panel.tsx`;
   - `studio/files-drawer.tsx`;
   - `studio/create-step.tsx`;
   - `studio/use-template-studio.ts`.
3. Implementar criação de rascunho, upload de exemplo, preview, validação,
   undo e apply.
4. Implementar `template-designer` no runtime config e o fence de caminhos.
5. Implementar o endpoint de chat SSE e a sessão interna.
6. Implementar i18n `templates.*`.
7. Testes unitários e de UI.

### 16.3 Fase 2 — Geração

1. Adicionar catálogo ao prompt do agente.
2. Implementar a ferramenta `template_render`.
3. Adicionar seletor de modelo no composer (`+` → Modelos).
4. Adicionar export PDF no desktop via `printToPDF`.
5. Adicionar miniatura e “Salvar como modelo”.
6. Testes e2e de geração.

### 16.4 Fase 3 — Apresentações

1. Adicionar `kind: "presentation"` na UI e no schema.
2. Adaptar preview para slides.
3. Export PDF por slide.
4. Export PPTX.
5. Testes.

### 16.5 Fase 4 — Compartilhamento

1. Definir componente `document-template` no Den.
2. Empacotar/desempacotar o template como plugin.
3. Permissões organizacionais.
4. Marketplace e versionamento.
5. Auditoria.

### 16.6 Arquivos prováveis

| Área | Arquivos |
|---|---|
| Taxonomia | `apps/app/src/react-app/domains/settings/extension-taxonomy.ts` |
| Biblioteca | `apps/app/src/react-app/domains/settings/library.ts` |
| Inventário | `apps/app/src/react-app/domains/settings/pages/mcp-view.tsx` |
| Seção | `apps/app/src/react-app/domains/settings/pages/extensions-view.tsx` |
| Rotas | `apps/app/src/react-app/shell/settings-route.tsx` |
| Cliente | `apps/app/src/app/lib/openwork-server.ts` |
| Servidor | `apps/server/src/server.ts`, `apps/server/src/templates.ts` |
| Caminhos | `apps/server/src/workspace-files.ts`, `packages/paths/index.mjs` |
| Runtime | `apps/server/src/openwork-runtime-config.ts` |
| Prompt | `apps/server/src/opencode-plugins/openwork-extensions-preview.ts` |
| Exemplo | `apps/server/src/opencode-plugins/openwork-office-attachments.ts`, `apps/server/src/pdf-attachments/pdfium.ts` |
| Preview | `apps/app/src/react-app/domains/session/artifacts/preview.tsx` (novo componente, não reutilizar o sandbox atual) |
| Reload | `apps/server/src/types.ts`, `apps/app/src/app/extensions.ts` |
| Export | `apps/server/src/portable-files.ts` |

---

## 17. Riscos e questões abertas

### 17.1 Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| A IA gerar layouts ruins | Modelos feios ou inconsistentes | Templates iniciais, preview visual, validação, iteração por prompt |
| Fidelidade de PDF | PDF diferente do preview | CSS de impressão, Chromium offscreen, avisos de overflow |
| Modelos sem visão/PDF | Exemplo não aproveitado | Fallback para texto extraído; aviso claro |
| Prompt injection no exemplo | Agente executa instruções maliciosas | Ferramentas restritas, fence de caminhos, sem shell/rede |
| Custo/latência | Edição lenta ou cara | Modelo escolhido pelo usuário, limites, streaming |
| Complexidade de CSS | Usuário não consegue ajustar | Prompt-first, editor avançado opcional |
| Conflito de edição | Perda de trabalho | Rascunho por cliente, baseRevision, diálogo de conflito |
| Armazenamento | Lixo de rascunhos | Expiração, cotas, limpeza |
| Confusão “modelo” vs “modelo de IA” | UX ambígua | “Modelo de documento” e “Modelo de IA” explícitos |
| Escopo global em servidor remoto | Permissão incorreta | Restringir a owner/local no MVP |

### 17.2 Decisões tomadas

1. **Modelos são um filtro/seção da Biblioteca**, ao lado dos componentes
   existentes.
2. **Escopo padrão: todos os workspaces.** Os modelos são criados e editados no
   escopo global por padrão; o escopo por workspace segue disponível internamente
   como fallback para web e workspaces remotos.
3. **O arquivo de exemplo pode ser guardado** no pacote, com aviso de
   privacidade e opção de remover.
4. **A gaveta de arquivos é somente leitura no MVP.** Não haverá editor de
   CSS/HTML avançado agora.
5. **PDF no desktop via `printToPDF`.** A impressão do navegador é apenas
   fallback para web.
6. **A sessão interna usa uma sessão real como pai**; se não houver nenhuma,
   cria uma âncora oculta `OpenWork Template Studio`. O motor não aceita
   `parentID` sem sessão-pai existente.
7. **Aprovar apenas aplicar/excluir/importar**; escritas no rascunho não pedem
   aprovação por arquivo.
8. **Usar a sessão interna do OpenCode com agente restrito**, para reutilizar
   providers, streaming e autenticação.
9. **Limites iniciais:** 10 MB por modelo, 50 MB por exemplo, 64 arquivos.
10. **Apresentações ficam para a fase 3**, mas o schema já nasce com
    `kind: "presentation"`.
11. **Compartilhamento via Den fica para a fase 4**, com o desenho da seção 18.
12. **Formato de compartilhamento:** alvo `document-template` de primeira classe
    no Den; componente `custom` apenas como ponte de piloto.

### 17.3 Questões ainda abertas

1. **Limite de payload do Den:** o pacote inteiro cabe em
   `normalizedPayloadJson`, ou os assets precisam de armazenamento próprio?
2. **Quem pode publicar modelos organizacionais:** owner/admin, como plugins, ou
   qualquer membro com permissão de compartilhar?
3. **Modelos instalados do Den:** somente leitura com “Duplicar para editar”
   (recomendado) ou editáveis com merge?
4. **Miniatura:** gerar no cliente ou no servidor? O servidor já terá o
   renderizador.
5. **Modelos de apresentação:** exportação PPTX via biblioteca externa ou apenas
   PDF por slide no primeiro momento?

---

## 18. Compartilhamento via Den (fase 4)

Esta seção responde como um Modelo sairia da Biblioteca local e chegaria a
outros membros da organização sem virar um arquivo solto por e-mail.

### 18.1 Como o Den compartilha componentes hoje

O Den já tem o mecanismo certo; ele só não conhece “modelo de documento”.

- Um **plugin** é um pacote nomeado com um ou mais **config objects**
  (memberships).
- Cada config object tem um tipo (`skill`, `agent`, `command`, `tool`, `mcp`,
  `hook`, `context`, `custom`, `script`, `workflow`, `app`) e um `latestVersion`
  com `rawSourceText`, `normalizedPayloadJson` e, no caso de skills, arquivos
  companheiros (`extraFiles`).
- Um plugin pode ser `orgWide` ou pertencer a um **marketplace**.
- `GET /v1/plugins/{id}/resolved` devolve o plugin e seus config objects.
- O Rocket instala o plugin resolvido no workspace, grava os arquivos e registra
  `pluginId`, `configObjectId`, `versionId` e `updatedAt`.
- Reinstalar/atualizar compara versões; desinstalar remove apenas os arquivos
  rastreados.
- O contrato do SDK expõe `normalizedPayloadJson` e `rawSourceText`; o servidor
  atual também lê `extraFiles` para bundles de skill, embora esse campo não
  apareça no tipo gerado do SDK. Isso precisa ser confirmado com o Den.

O compartilhamento de Modelos deve reutilizar exatamente esse caminho, com um
tipo de componente próprio.

### 18.2 Opção adotada: `document-template` de primeira classe

Adicionar `document-template` ao conjunto de `objectType` do Den (ao lado de
`app`, `workflow` etc.). Um plugin de modelo teria um componente:

```json
{
  "type": "document-template",
  "input": {
    "normalizedPayloadJson": {
      "kind": "document-template",
      "schemaVersion": 1,
      "manifest": { "...": "conteúdo de template.json" },
      "files": [
        {
          "path": "layout.html",
          "encoding": "utf8",
          "sha256": "...",
          "content": "<!doctype html>..."
        },
        {
          "path": "styles/template.css",
          "encoding": "utf8",
          "sha256": "...",
          "content": ":root { ... }"
        },
        {
          "path": "assets/logo.png",
          "encoding": "base64",
          "sha256": "...",
          "content": "iVBORw0KGgo..."
        }
      ],
      "thumbnail": "data:image/png;base64,..."
    },
    "metadata": {
      "name": "Relatório Mensal",
      "description": "Relatório executivo mensal...",
      "kind": "document",
      "tags": ["relatório", "mensal"]
    }
  }
}
```

Regras do payload:

- `manifest` é o mesmo `template.json` local.
- Arquivos de texto vão em UTF-8; binários em base64.
- `examples/source.*` **não** é publicado por padrão.
- `preview/` e rascunhos não são publicados.
- `thumbnail` é gerada a partir de `examples/sample.json`.
- O Den valida manifesto, caminhos, tamanho, tipos e ausência de scripts/URLs
  externas antes de aceitar a versão.
- O pacote é imutável por versão; publicar de novo cria uma nova versão do
  config object, não um plugin novo.

Se o limite de payload do Den for pequeno para assets binários, há duas saídas:

1. usar um armazenamento de artefatos do Den e guardar apenas URLs/hashes no
   payload; ou
2. no primeiro momento, permitir apenas templates “leves” (CSS, SVG, HTML,
   fontes pequenas e imagens em `data:`), com limite explícito.

O caminho 1 é o correto para logos e imagens grandes; o caminho 2 permite um
piloto sem mudar o armazenamento do Den.

### 18.3 Fluxo de publicação

1. O usuário abre o modelo na Biblioteca e escolhe **Publicar no Den**.
2. Escolhe o destino:
   - **Só para mim** (plugin privado);
   - **Organização** (`orgWide`);
   - **Marketplace** específico.
3. Confirma nome, descrição, tags, tipo e miniatura.
4. Escolhe se o arquivo de exemplo original será incluído. O padrão é **não**;
   apenas `sample.json` genérico é publicado.
5. O Rocket monta o payload e chama:
   - `POST /v1/plugins` para o primeiro publish; ou
   - `POST /v1/config-objects/{configObjectId}/versions` para publishes
     seguintes.
6. O Den devolve `pluginId`, `configObjectId` e `versionId`.
7. O Rocket grava a origem `den` no modelo local e mostra **Publicado** com link
   para o Den.
8. O modelo local continua editável; publicar de novo gera uma nova versão.

### 18.4 Fluxo de descoberta, instalação e atualização

1. Outro membro abre **Biblioteca → Modelos → Do Den** (ou o marketplace da
   organização).
2. Vê nome, descrição, tipo, tags, miniatura e autor.
3. Instala. O Rocket resolve o plugin e grava os arquivos em:
   `.opencode/templates/<namespace-do-plugin>/<slug>/`
   O listador de modelos precisa aceitar esse layout aninhado, como o listador
   de skills já faz.
4. Registra no estado de importação:
   `pluginId`, `configObjectId`, `versionId`, `updatedAt`, `marketplaceId`.
5. O modelo aparece na Biblioteca com o selo **Gerenciado pelo Den** e é
   somente leitura.
6. Quando o Den publica uma versão nova, o Rocket mostra **Atualização
   disponível**.
7. Atualizar substitui os arquivos gerenciados, com backup da versão anterior.
8. Desinstalar remove apenas os arquivos rastreados; modelos locais não são
   tocados.

### 18.5 Local versus gerenciado

Para evitar conflito de merge na primeira versão:

- **Modelo local:** editável no Estúdio, publicável.
- **Modelo instalado do Den:** somente leitura.
- Para personalizar, o usuário escolhe **Duplicar para editar**; a cópia nasce
  local, com o mesmo pacote e sem vínculo de atualização.
- O autor edita o modelo local original e publica uma nova versão.
- Não há sincronização bidirecional nem merge automático na fase 4.

Isso é simples, previsível e evita sobrescrever o trabalho de quem instalou.

### 18.6 Permissões e governança

- Quem pode publicar segue os papéis do Den: owner/admin para `orgWide`,
  curadoria para marketplaces.
- Quem pode instalar segue o acesso ao plugin/marketplace.
- O Rocket respeita `canManageExtensions` e o estado read-only do servidor.
- Publicar, instalar, atualizar e desinstalar entram na auditoria.
- Modelos não têm credenciais; não há `perMember`/`shared` como em MCPs.
- Uma organização pode, no futuro, definir um modelo padrão por tipo de
  documento (fase posterior).

### 18.7 Privacidade ao publicar

- `examples/source.*` fica de fora por padrão.
- `sample.json` deve ser genérico; o Estúdio avisa se detectar padrões de dados
  pessoais.
- Assets podem conter logotipos e imagens internas; a permissão do marketplace
  controla quem vê.
- A prévia publicada usa apenas dados de exemplo.
- Nada do conteúdo é enviado ao Den sem uma ação explícita de publicação.

### 18.8 Ponte de piloto sem mudar o Den

Decisão: o alvo é `document-template` de primeira classe. Se o Den não puder
adicionar o tipo novo no prazo do piloto, o mesmo pacote pode ser publicado como
um componente `custom` e migrado depois. Essa ponte é temporária, não o desenho
final.

O pacote seria publicado como um componente `custom`:

```json
{
  "type": "custom",
  "input": {
    "normalizedPayloadJson": {
      "kind": "document-template",
      "schemaVersion": 1,
      "manifest": { "...": "..." },
      "files": ["..."]
    },
    "metadata": {
      "name": "Relatório Mensal",
      "documentTemplate": true
    }
  }
}
```

- O endpoint `POST /v1/plugins` já aceita `custom`.
- O instalador do Rocket reconhece `metadata.kind === "document-template"` e
  grava em `.opencode/templates/...`.
- Vantagem: funciona sem alteração no Den.
- Desvantagens: sem validação específica, sem miniatura nativa, sem
  descoberta por tipo no marketplace e com risco de o payload ser tratado como
  texto genérico.
- Migrar para `document-template` depois é possível mantendo o mesmo schema de
  payload.

### 18.9 Mudanças necessárias no Rocket

- `CloudPluginConfigObjectType` e `normalizeConfigObjectType` em
  `apps/server/src/cloud-plugins.ts`.
- Mapeamento de caminho de instalação para `.opencode/templates/`.
- `CloudImportedPluginFile` com `objectType: "document-template"`.
- `parsePluginConfigObjectType` e `LibraryPluginFileKind` no app.
- Estado de importação com `managed`/`readOnly` e `versionId`.
- UI de publicar, instalar, atualizar e desinstalar.
- Tipos de `DenOrgPlugin`/`componentCounts` para o novo tipo.
- Testes de resolução, instalação, atualização e remoção.

### 18.10 Mudanças necessárias no Den

- Novo `objectType: "document-template"` (ou convenção `custom` no piloto).
- Validação do payload: manifesto, caminhos, tamanho, scripts, URLs externas.
- Projeção de miniatura, tipo, tags e contagem no marketplace.
- Limite de payload ou armazenamento de artefatos para assets binários.
- Permissões de publicação e curadoria.
- Versionamento e `updatedAt` confiáveis para o Rocket detectar atualizações.

O Den é um serviço externo a este repositório; essa parte depende de
coordenação de contrato e não pode ser concluída apenas no Rocket.

### 18.11 Resumo do fluxo

```text
Autor                                Den                         Membro
  │                                   │                             │
  │  Publicar modelo                  │                             │
  ├──────────────────────────────────▶│  plugin + config object     │
  │                                   │  versão 1                   │
  │                                   │                             │
  │                                   │◀────────────────────────────┤
  │                                   │  instalar do marketplace    │
  │                                   │                             │
  │                                   ├────────────────────────────▶│
  │                                   │  arquivos em .opencode/     │
  │                                   │  templates/<ns>/<slug>/     │
  │                                   │                             │
  │  Publicar versão 2                │                             │
  ├──────────────────────────────────▶│                             │
  │                                   │──── atualização disponível ─▶
  │                                   │                             │
  │                                   │◀──── atualizar (explícito) ──┤
  │                                   │                             │
```

---

## Apêndice A — Exemplo completo de `template.json`

```json
{
  "schemaVersion": 1,
  "slug": "relatorio-mensal",
  "name": "Relatório Mensal",
  "description": "Relatório executivo mensal com capa, resumo e seções de indicadores.",
  "kind": "document",
  "language": "pt-BR",
  "tags": ["relatório", "mensal", "executivo"],
  "page": {
    "size": "A4",
    "orientation": "portrait",
    "margin": { "top": "18mm", "right": "18mm", "bottom": "18mm", "left": "18mm" }
  },
  "render": {
    "layout": "layout.html",
    "styles": ["styles/template.css", "styles/print.css"],
    "assets": ["assets/logo.svg"],
    "sampleData": "examples/sample.json",
    "sampleVariants": {
      "longo": "examples/sample.long.json",
      "vazio": "examples/sample.empty.json"
    },
    "maxPages": 30
  },
  "slots": {
    "title": { "type": "text", "label": "Título", "required": true, "maxLength": 160 },
    "subtitle": { "type": "text", "label": "Subtítulo" },
    "period": { "type": "text", "label": "Período" },
    "summary": { "type": "markdown", "label": "Resumo executivo" },
    "sections": {
      "type": "list",
      "label": "Seções",
      "item": {
        "type": "object",
        "fields": {
          "heading": { "type": "text", "required": true, "maxLength": 120 },
          "body": { "type": "markdown" },
          "table": { "type": "table", "columns": ["Indicador", "Meta", "Realizado"] }
        }
      }
    },
    "footer": { "type": "text", "label": "Rodapé" }
  },
  "instructions": "instructions.md",
  "generation": {
    "whenToUse": "Use para relatórios mensais de resultados, com capa, resumo executivo e seções de indicadores.",
    "output": "pdf",
    "fileName": "relatorio-mensal-{date}.pdf"
  }
}
```

## Apêndice B — Tipos TypeScript propostos

```ts
export type TemplateKind = "document" | "presentation";
export type TemplateScope = "workspace" | "global";

export type TemplateSlotType =
  | "text"
  | "markdown"
  | "number"
  | "date"
  | "image"
  | "table"
  | "list"
  | "object"
  | "boolean";

export type TemplateSlot = {
  type: TemplateSlotType;
  label: string;
  description?: string;
  required?: boolean;
  maxLength?: number;
  columns?: string[];
  item?: TemplateSlot;
  fields?: Record<string, TemplateSlot>;
  enum?: string[];
  default?: unknown;
};

export type TemplateManifest = {
  schemaVersion: 1;
  slug: string;
  name: string;
  description: string;
  kind: TemplateKind;
  language: string;
  tags: string[];
  page?: {
    size: "A4" | "Letter" | "custom";
    width?: string;
    height?: string;
    orientation: "portrait" | "landscape";
    margin: string | { top: string; right: string; bottom: string; left: string };
  };
  slide?: { width: number; height: number };
  render: {
    layout: string;
    styles: string[];
    assets?: string[];
    sampleData: string;
    sampleVariants?: Record<string, string>;
    maxPages?: number;
  };
  slots: Record<string, TemplateSlot>;
  instructions: string;
  generation: {
    whenToUse: string;
    output: "html" | "pdf";
    fileName?: string;
  };
};

export type TemplateSummary = {
  slug: string;
  name: string;
  description: string;
  kind: TemplateKind;
  scope: TemplateScope;
  tags: string[];
  revision: string;
  updatedAt: number;
  thumbnailUrl?: string;
};

export type TemplateValidationIssue = {
  severity: "error" | "warning";
  code: string;
  message: string;
  path?: string;
  slot?: string;
};

export type TemplatePreview = {
  html: string;
  revision: string;
  pages: number;
  warnings: TemplateValidationIssue[];
  variant: string;
};
```

## Apêndice C — Chaves de i18n iniciais

```text
templates.title
templates.filter
templates.filter_all
templates.badge
templates.empty_title
templates.empty_description
templates.new
templates.create_title
templates.create_description
templates.edit_title
templates.studio_title
templates.studio_subtitle
templates.name_label
templates.description_label
templates.kind_document
templates.kind_presentation
templates.kind_presentation_soon
templates.scope_workspace
templates.scope_global
templates.example_label
templates.example_hint
templates.example_privacy
templates.example_remove
templates.example_too_large
templates.example_unsupported
templates.prompt_placeholder
templates.prompt_send
templates.model_label
templates.model_change
templates.preview_title
templates.preview_page
templates.preview_variant_default
templates.preview_variant_long
templates.preview_variant_empty
templates.preview_zoom
templates.preview_refresh
templates.preview_generate_sample
templates.preview_open
templates.preview_warnings
templates.files_title
templates.files_advanced
templates.files_read_only
templates.files_edit_warning
templates.save
templates.saving
templates.saved
templates.save_draft
templates.draft_saved_at
templates.draft_unsaved
templates.discard
templates.discard_confirm
templates.undo
templates.duplicate
templates.export
templates.import
templates.delete
templates.delete_confirm
templates.conflict_title
templates.conflict_description
templates.conflict_keep
templates.conflict_reload
templates.conflict_duplicate
templates.validation_title
templates.validation_errors
templates.validation_warnings
templates.validation_fix_with_ai
templates.error_provider
templates.error_read_only
templates.error_global_scope
templates.error_preview
templates.error_apply
templates.error_cancel
```

---

## Apêndice D — Resumo das mudanças por camada

| Camada | Mudança |
|---|---|
| Produto | Novo componente “Modelo” na Biblioteca |
| UI | Filtro, seção, cards, detalhe e Estúdio flutuante |
| Estado | Rascunho, revisão, validação, preview, modelo de IA |
| Backend | Pacote, drafts, apply atômico, catálogo, render, SSE |
| Motor | Agente `template-designer`, fence de caminhos, sessão oculta |
| Prompt | Catálogo de modelos e instruções de uso |
| Segurança | Sanitização, sandbox, CSP, limites, permissões |
| Testes | Unitários, servidor, UI e e2e |
| Export | Inclusão de `.opencode/templates/` |

---

**Fim da especificação.**
