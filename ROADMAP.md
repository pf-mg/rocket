---
up:
  - "[[rocket]]"
---
# Roadmap

Macroentregas da migração e da validação do **harness Rocket**. O código foi importado do `PleiadesRocket-backup` no commit `0818b59623d55a110931219603fd3596eff6763e`; o servidor de inferência distribuída fica no projeto externo `pleiades` (Pleiades 1.0.0, um fork do LiteLLM, já em execução no servidor do piloto). O [histórico do Rocket](docs/historico/README.md) registra a origem dos deltas. Datas e milestones ainda não foram definidos.

**Legenda:** ○ Não iniciado · ◐ Em andamento · ● Concluído · ! Bloqueado

## ● Preparação documental

**Objetivo:** tornar o escopo, as decisões e as provas antigas encontráveis sem atribuir ao novo repositório entregas que ainda não possui.

- ● Adaptar `README.md`, `ROADMAP.md`, `CHANGELOG.md` e `docs/DECISIONS.md`.
- ● Preservar a especificação histórica da integração no lado Rocket e identificar os deltas do harness no backup.

**Critério de conclusão:** documentação navegável, sem links fictícios nem alegação de release antes da publicação.

## ◐ v0.1 — Base de código migrada

**Objetivo:** obter neste repositório uma base executável e rastreável do harness Rocket, incluindo seu cliente de integração com Pleiades.

**Previsão:** a definir.  
**Milestone:** ainda não criado.

- ● Registrar o commit de origem e importar aplicativo, harness, sidecar OpenWork e adapter cliente, sem servidor ou nodes do Pleiades.
- ● Ajustar workspace e lockfile para os pacotes presentes.
- ● Reproduzir instalação, build, typecheck e testes principais no novo diretório.
- ◐ Revisar pacotes, scripts, licenças, avisos e configuração herdados antes da primeira release.
- ○ Fazer o aceite visual do build migrado.

**Critério de conclusão:** código presente, build reproduzível, recorte aprovado e diferenças conhecidas em relação ao backup documentadas.

## ○ v0.2 — Integração validada (caminho crítico)

**Objetivo:** comprovar que o cliente Rocket usa corretamente o contrato do projeto externo `pleiades`.

**Caminho crítico:** validar o cliente Rocket contra uma instância do Pleiades — contrato, `/models`, `/v1/chat/completions`, painel Pleiades e aceite visual. Este é o marco que destrava o piloto.

**Previsão:** a definir.  
**Milestone:** ainda não criado.

- ◐ Alinhar com o projeto `pleiades` a versão e a documentação do contrato de integração. O Pleiades publicou o contrato 1.0.0 (`docs/rocket-api-contract.md` daquele repositório); falta o Rocket conferir e adotar.
- ● Reexecutar os 19 testes locais do adapter Rocket.
- ○ Fazer uma prova de integração contra uma instância de teste do Pleiades, incluindo `/models` e `/v1/chat/completions`.
- ○ Verificar pt-BR, identidade visual, seleção de modelos e credenciais no build de desenvolvimento.
- ○ Concluir o aceite visual do painel Pleiades, pendente no último registro histórico.
- ○ Rever credenciais, configuração e comunicação externa do Rocket conforme o código efetivamente importado.
- ○ Usar `auto` como modelo padrão do provedor Pleiades e enviar um `x-pleiades-session-id` estável por conversa.
- ○ Mostrar no seletor o multiplicador de consumo de cada modelo (`pleiades.multiplier`) e o estado da cota (`GET /v1/pleiades/quota`).
- ○ Oferecer o grupo "Minha GPU" (`minha-gpu/<modelo>`) e o registro guiado da máquina do usuário como worker.
- ○ Permitir que o dono de um worker escolha os modelos da própria máquina sem o terminal (depende da rota correspondente no Pleiades).
- ○ Oferecer um modo direto com o Ollama local, sem passar pelo Pleiades, deixando claro para o usuário que não há cota nem registro.
- ○ Tratar com mensagens próprias os erros `403 account_pending`, `429 quota_exceeded`/`quota_wait_timeout`, `503 own_worker_unavailable` e `503 identity_unavailable`.

**Critério de conclusão:** cliente Rocket funcional contra o contrato externo, provas registradas e pendências conhecidas antes de um piloto.

## ○ v1.0 — Piloto e preparação de produção

**Objetivo:** preparar o uso institucional regular após a validação técnica e operacional.

**Previsão:** a definir; o plano antigo apontava produção até 2027, sujeita a replanejamento.  
**Milestone:** ainda não criado.

- ○ Definir piloto, empacotamento, atualização e suporte das instalações previstas.
- ○ Tratar configuração e segredos do cliente, atualização, rollback, homologação e documentação operacional do desktop.
- ○ Revalidar licenças e condições de distribuição do código e das dependências efetivamente usados.

**Critério de conclusão:** aceite institucional e operacional registrado, com versão publicada e procedimento de suporte.

## ● Melhorias da Biblioteca de Prompts

**Objetivo:** evoluir a biblioteca global de prompts depois do MVP, sem alterar o modelo de execução de tarefas nem bloquear a validação do Pleiades.

**Situação:** o MVP e as melhorias abaixo estão concluídos: prompts globais por usuário, seção no menu `+`, busca fuzzy, favoritos, recentes, variáveis com formulário dinâmico, editor visual, importação/exportação JSON, filtro por tags, detecção de duplicatas, pré-visualização e “Inserir e enviar”. Consulte [Biblioteca de prompts e variáveis](docs/biblioteca-de-prompts.md).

- ● **Filtro por tags no topo do menu `+`.** As tags usadas nos prompts aparecem como filtros combináveis com a busca textual.
- ● **Detecção de prompt duplicado ao salvar.** Nome ou conteúdo duplicado gera um aviso com opções de salvar mesmo assim ou cancelar.
- ● **Pré-visualização do prompt final antes de inserir.** O conteúdo é exibido com as variáveis substituídas antes da inserção.
- ● **“Inserir e enviar” como ação secundária.** O prompt preenchido pode ser inserido e enviado em uma única ação, mantendo “Inserir” como padrão.
- ● **Indicação de uso recente e contagem de uso.** Os prompts mostram usos e recência no seletor e na Biblioteca.

**Critério de conclusão:** filtros, pré-visualização e inserção utilizáveis em pt-BR, sem regressão no fluxo atual; duplicatas, contagem e ordenação cobertas por testes; comportamento documentado.

## Fora do escopo atual

- Implementar, testar internamente ou operar o servidor e os nodes de inferência distribuída do projeto `pleiades` neste repositório.
- Expansão para outros órgãos, que exige avaliação própria.
- Uso ou derivação de componentes `ee/` sem decisão e cobertura institucional específicas.
- Reimplementação de recursos do legado que já tenham equivalente suficiente na base adotada.
