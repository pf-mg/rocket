---
up:
  - "[[rocket]]"
---
# Ajuda do usuário, tour guiado e site público

Especificação da central de ajuda interna do Rocket, do primeiro uso guiado, do site público no GitHub Pages e do canal de feedback.

- **Data:** 2026-12-17
- **Status:** Fase 1 e parte local da Fase 2 implementadas; publicação do Pages, deploy do Worker e revisão editorial pendentes
- **Escopo:** usuário final. Não altera o servidor de inferência nem o contrato com o Pleiades.

## Objetivos

- Permitir que uma pessoa nova configure o mínimo e execute a primeira tarefa sozinha, mesmo sem internet.
- Explicar as telas e os recursos do Rocket em pt-BR e inglês, com a mesma fonte de conteúdo para app, site e agente.
- Oferecer um canal de feedback que não dependa de login nem de uma nova caixa de e-mail.
- Manter pequeno o delta sobre a base aberta, conforme a [DEC-001](DECISIONS.md#dec-001).

## Fora de escopo desta entrega

- Login, conta de usuário ou sincronização entre máquinas.
- Novos idiomas além de pt-BR e inglês (a estrutura já os prevê).
- Canal de suporte por e-mail, Discord ou chat interno.
- Tutoriais em vídeo.

## Decisões adotadas

| Tema | Decisão |
|---|---|
| Fonte de conteúdo | `docs/usuario/{pt-BR,en}/` no repositório, com imagens compartilhadas em `docs/usuario/imagens/` |
| Central de ajuda no app | Rota interna `/help` (e `/help/:slug`), offline, com busca local; botão opcional para abrir a versão pública no navegador |
| Site público | Gerador estático próprio em `apps/site/` + `scripts/user-docs/build-site.mjs` lendo o mesmo conteúdo, publicado no GitHub Pages com landing page, download e páginas institucionais |
| Repositório e URL | Organização `pf-mg`, repositório `rocket`; Pages padrão em `https://pf-mg.github.io/rocket/`, com base configurável para domínio próprio futuro |
| Idioma padrão | pt-BR na raiz (`/`) e inglês em `/en/`, com link visível para troca de idioma |
| Primeiro uso | Tour com holofote em passos essenciais + checklist não bloqueante “Comece por aqui” na barra lateral |
| Persistência do tour | Preferências locais do perfil, sem login; “Rever tour” na Ajuda e nas Configurações |
| Feedback | Formulário interno com prévia do diagnóstico e ações de copiar/salvar; envio opcional para Cloudflare Worker que abre issue em repositório privado |
| Sem login | O Rocket continua sem conta; ajuda, tour, checklist e feedback funcionam por perfil local |
| Privacidade | Sem telemetria nova; envio de feedback é explícito e mostra antes o que será enviado |

## Conteúdo

### Estrutura

```text
docs/usuario/
  pt-BR/
  en/
  imagens/
```

Cada artigo é Markdown com frontmatter (`title`, `description`, `sidebar.order`, `tags`) e o mesmo slug nos dois idiomas. Imagens ficam em `docs/usuario/imagens/` e são referenciadas pelo mesmo caminho relativo nos dois idiomas.

`docs/usuario/locales.json` define os idiomas habilitados, rótulos, direção (`ltr`/`rtl`) e ordem das seções. pt-BR e inglês estão habilitados; espanhol, francês, chinês, japonês e árabe (RTL) já estão declarados com `enabled: false` para tradução futura sem reorganizar a estrutura.

### Artigos iniciais

| Slug | Assunto |
|---|---|
| `comecar/visao-geral` | O que é o Rocket, inferência local/institucional e privacidade |
| `comecar/primeira-tarefa` | Escolher workspace, modelo e executar a primeira tarefa |
| `configurar/pleiades` | Configurar URL, credenciais e modelos do Pleiades em Biblioteca → Pleiades |
| `configurar/provedores-locais` | Ollama, LM Studio e endpoints compatíveis com OpenAI |
| `trabalhar/workspace-e-sessoes` | Criar, organizar e arquivar workspaces e sessões |
| `trabalhar/arquivos-e-navegador` | Painel de arquivos e navegador integrado, incluindo guardas |
| `trabalhar/autonomia-e-permissoes` | Modos de autonomia, permissões e limites |
| `trabalhar/modo-de-execucao` | Como mudar o modo de execução da sessão atual e o padrão do workspace |
| `recursos/biblioteca-e-prompts` | Biblioteca, prompts globais, skills e plugins |
| `recursos/rag-do-workspace` | Indexação local, formatos e fontes |
| `recursos/modelos-de-documentos` | Criar modelos e gerar documentos e apresentações |
| `problemas/comuns` | Erros frequentes, diagnóstico e suporte |

Os textos iniciais são redigidos com apoio de IA e revisados pela pessoa responsável. O conteúdo não pode expor dados reais: capturas e exemplos usam o perfil de demonstração.

### Compilação e validação

Script `scripts/user-docs/build.mjs`:

1. Lê `docs/usuario/`.
2. Valida frontmatter, slugs duplicados, paridade de slugs entre idiomas, imagens ausentes e links internos.
3. Gera manifesto por idioma com HTML, título, descrição, ordem, tags e texto de busca.
4. Copia imagens para o bundle do app e para o site.
5. Falha em caso de erro de estrutura ou link interno quebrado.

O app importa o manifesto gerado no build; não interpreta Markdown em tempo de execução. O site lê os arquivos diretamente.

### Manutenção

Regra registrada em `CONTRIBUTING.md`: toda mudança de tela ou fluxo atualiza a documentação correspondente e, quando aplicável, os passos do tour no mesmo PR. Texto ausente em um idioma faz *fallback* para o outro e aparece sinalizado na interface.

## Central de ajuda no app

### Rotas e telas

- `/help` — índice com navegação lateral, busca local e destaque para “Comece por aqui”.
- `/help/:slug` — artigo, links internos, “voltar”, “abrir site no navegador” e botão de feedback.
- `/help/:slug` aceita links profundos vindos de telas, mensagens de erro e do tour.

### Integrações

- `apps/app/src/react-app/domains/session/sidebar/account-status-menu.tsx`: o item `Docs` navega para `/help` em vez de abrir `https://openworklabs.com/docs`.
- `apps/desktop/electron/main.mjs` e menu nativo: o item de documentação envia evento ao renderer para abrir `/help`.
- `apps/app/src/react-app/shell/command-palette.tsx`: comandos de documentação e feedback passam a usar os fluxos do Rocket.
- Configurações gerais: links de ajuda e comunidade apontam para o Rocket; mantém-se apenas o que fizer sentido no perfil institucional.
- O endereço do site público fica em uma única configuração de build, para suportar `/rocket/` ou domínio próprio.

### Busca e idioma

- Busca local por título, descrição, tags e corpo, sem dependência de rede.
- Idioma segue a preferência do app; artigo ausente no idioma escolhido usa o outro idioma com aviso.
- O seletor de idioma do app continua sendo a fonte para a interface; o site tem seletor próprio.

## Primeiro uso guiado

### Boas-vindas e escolha do workspace

A tela inicial de boas-vindas explica que um workspace é uma pasta do computador e que o agente só acessa locais autorizados. O botão principal escolhe a pasta e cria o primeiro workspace; o botão “Ver tutoriais” abre a central de ajuda sem exigir workspace.

Depois da criação, o tour essencial é solicitado explicitamente com o workspace criado e o item “Criar um workspace” do checklist já nasce concluído. O diálogo flutuante de boas-vindas não é repetido, porque a tela inicial já cumpriu esse papel.

### Tour essencial com holofote

Disparado uma única vez, depois que o usuário já tem um workspace e a interface está pronta:

1. Workspace
2. Nova sessão
3. Seletor de modelo
4. Configurar provedores (Pleiades ou local)
5. Arquivos (painel à direita)
6. Navegador integrado (painel à direita)
7. Biblioteca (inclui modelos de documentos)
8. Onde está a Ajuda

Regras:

- Passos ancorados por atributos `data-tour` nos componentes existentes.
- Sempre pulável; `Esc` encerra; foco visível e navegação por teclado.
- Se o alvo não estiver visível, o passo abre o painel necessário quando isso for possível ou mostra um cartão central equivalente.
- Respeita `prefers-reduced-motion`.
- Estado persistido em `localStorage` por perfil local. “Rever tour” disponível na Ajuda e nas Configurações.

### Checklist “Comece por aqui”

Seção compacta e dispensável na barra lateral, com itens que abrem o tutorial ou a ação correspondente. Itens essenciais podem ser concluídos automaticamente quando a capacidade é detectada (por exemplo, ao conectar Pleiades ou Ollama) ou quando o tour correspondente é concluído no botão **Concluir**; pular ou fechar o tour não marca o item. Itens opcionais aceitam marcação manual.

Sugestões iniciais:

- Configurar o Pleiades
- Ativar o RAG do workspace
- Criar um modelo de documento
- Explorar a Biblioteca de prompts
- Conhecer o navegador integrado

Os tours opcionais por recurso ficam ligados aos itens do checklist e à Ajuda, sem interromper quem não os usa. Todos os itens abrem o tour correspondente; “Conhecer o navegador integrado” abre o painel do navegador e destaca a barra de endereço, sem sair para a página de documentação. Se o item ou **Rever tour** for acionado fora da tela principal (Biblioteca, Configurações ou Ajuda), o Rocket volta à sessão do workspace antes de iniciar o tour.

### Estado local

Chaves versionadas e isoladas da configuração do app, por exemplo `rocket.help.tour.v1` e `rocket.help.checklist.v1`, contendo apenas conclusão, dispensa e versão vista. O reset de onboarding existente também pode limpar esses estados.

## Site público

- Gerador estático próprio (`scripts/user-docs/build-site.mjs`, sem dependências novas) a partir do manifesto de `docs/usuario/`: landing page, download, documentação, “Quem somos”, “Contato” e “Privacidade”.
- Landing com link para a última release no GitHub; sem release publicada, mostra estado “em breve” e aponta para a página de Releases.
- Documentação nas duas línguas com busca local no cliente (índice JSON gerado no build) e link “editar no GitHub”. O CSS/JS do site fica em `apps/site/src/` e o build em `apps/site/dist/` (não versionado).
- Contribuidores listados automaticamente no build a partir da API do GitHub, usando o `GITHUB_TOKEN` da Action, sem expor e-mails; lista manual de mantenedores pode complementar.
- Build com `base` configurável (`/rocket/` por padrão), favicon e identidade visual do Rocket.
- Páginas institucionais sem e-mail novo: contato via feedback do app e/ou issues do GitHub; política de privacidade descreve o perfil local, ausência de telemetria e o conteúdo enviado no feedback.
- pt-BR na raiz (`/`) e inglês em `/en/`, com seletor de idioma visível na landing e na documentação.
- Workflow `.github/workflows/pages.yml`: valida docs, faz build do site e publica no Pages a cada push em `main`.
- A organização precisa ser `pf-mg` (handle válido; `PF_MG` não é permitido pelo GitHub) e o repositório público. O endereço padrão será `https://pf-mg.github.io/rocket/`; domínio próprio é opcional via CNAME.

## Feedback e suporte

### Formulário no app

- Aberto pela Ajuda, menu de status e command palette.
- Campos: tipo (problema, sugestão, dúvida), mensagem, contato opcional.
- Diagnóstico técnico inclui versão do app, sistema, idioma e estado grosseiro da conexão. Nunca inclui chaves, tokens, prompts, conversas, arquivos ou caminhos pessoais.
- O app usa o sanitizador de diagnóstico existente e mostra a prévia completa antes do envio.
- Ações: copiar relatório, salvar relatório `.md`/`.json` e enviar (somente quando o endpoint estiver configurado e houver conectividade).
- Falha de envio mantém o conteúdo na tela e oferece copiar/salvar.
- Sem login. Um identificador aleatório local pode ser enviado apenas para deduplicação; o relatório não exige contato.

### Worker de recebimento

- Código em `services/feedback-worker/` (Cloudflare Worker + Wrangler).
- Valida método, tamanho e campos; limita taxa por origem; rejeita conteúdo acima do limite.
- Cria issue em repositório privado (ex.: `pf-mg/rocket-feedback`) com token fine-grained limitado a Issues.
- CORS restrito ao site e ao app desktop; não confia em segredo embutido no cliente.
- Configuração de segredos e deploy passo a passo em `docs/operacao/feedback-worker.md`.
- Sem `CLOUDFLARE_API_TOKEN` ou endpoint configurado, o botão “Enviar” fica oculto e o fluxo local continua funcionando.

## Capturas de tela automatizadas

- Script `scripts/docs-screenshots.mjs` com Playwright e um perfil/workspace de demonstração fictício.
- Gera capturas em pt-BR e inglês para `docs/usuario/imagens/`, usando dados fictícios e nenhum dado real.
- Na primeira entrega, cobre as telas principais: boas-vindas/sessão vazia, seletor de modelo, menu de status, Biblioteca, Ajuda e diálogo de feedback.
- Telas que dependem do motor local usam mock mínimo no script ou são adicionadas depois, sem bloquear o deploy.

## Conhecimento para o agente (Fase 2)

- Adaptar `apps/server/src/opencode-plugins/openwork-capabilities-knowledge.ts` ao Rocket: prompt sem recursos do OpenWork Cloud, texto em conformidade com o perfil institucional e ferramentas renomeadas para `rocket_docs_search` e `rocket_docs_read`.
- As ferramentas leem o mesmo manifesto de `docs/usuario/` empacotado no app, permitindo responder “como faço X no Rocket?” com base na documentação e citar o caminho do artigo.
- Remover referências a documentação do OpenWork quando não forem necessárias para atribuição/licença.

## Fases

### Fase 1 — MVP público (7 dias)

- Conteúdo inicial bilíngue e compilador com validações.
- Rota `/help` offline com busca, links profundos e “abrir site no navegador”.
- Troca dos links de Docs no app, Electron e command palette.
- Tour essencial (incluindo arquivos e navegador) e seção “Comece por aqui”.
- Site com landing, download, docs, páginas institucionais, contribuidores e workflow de Pages.
- Capturas automatizadas das telas principais.
- Formulário de feedback com prévia, copiar e salvar.
- Código do Worker e documentação de deploy.

### Fase 2 — Apoio contínuo

- ○ Deploy do Worker e ativação do envio (código e passo a passo prontos; depende de conta Cloudflare e repositório privado).
- ● Grounding do agente nas docs do Rocket: prompt próprio, ferramentas `rocket_docs_search`/`rocket_docs_read`, docs empacotadas em `Resources/rocket-docs` e testes.
- ● Tours opcionais por recurso (modelos de documentos, prompts e RAG) e ampliação do checklist.
- ○ Mais tutoriais e revisão editorial.
- ◐ Estrutura para novos idiomas (espanhol, francês, chinês, japonês, árabe com RTL): metadados em `locales.json`, fallback para inglês e direção RTL suportada na ajuda; traduções ainda não habilitadas.

## Critérios de aceite da Fase 1

- Todos os links de documentação do app abrem `/help` ou o site do Rocket, sem URLs do OpenWork.
- Com rede desligada, `/help` abre, a busca funciona e os artigos são legíveis.
- pt-BR e inglês têm os mesmos slugs e a compilação falha em caso de divergência.
- O tour essencial aparece uma vez, pode ser pulado, é acessível por teclado e pode ser revisto.
- “Comece por aqui” é dispensável e não bloqueia o uso.
- O feedback mostra a prévia do diagnóstico, copia e salva relatório sem rede; nenhum segredo ou conteúdo de conversa é incluído.
- O site compila com base `/rocket/`, tem landing, download, docs e páginas institucionais, e o workflow de Pages passa.
- `pnpm typecheck`, testes do app e build passam.
- Nenhuma captura ou texto de exemplo contém dados reais ou internos.

## Referências

- [Decisões do Rocket](DECISIONS.md)
- [Roadmap](../ROADMAP.md)
- [Documentação do OpenWork](https://openworklabs.com/docs) — referência de organização task-oriented, não de conteúdo.
