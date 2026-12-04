---
up:
  - "[[rocket]]"
---
# Roadmap

Macroentregas da migração e da validação do **harness Rocket**. O código foi importado do `PleiadesRocket-backup` no commit `0818b59623d55a110931219603fd3596eff6763e`; o servidor de inferência distribuída ficará no projeto externo `pleiades`, ainda a ser criado. O [histórico do Rocket](docs/historico/README.md) registra a origem dos deltas. Datas e milestones ainda não foram definidos.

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

- ○ Alinhar com o projeto `pleiades` a versão e a documentação do contrato de integração.
- ● Reexecutar os 19 testes locais do adapter Rocket.
- ○ Fazer uma prova de integração contra uma instância de teste do Pleiades, incluindo `/models` e `/v1/chat/completions`.
- ○ Verificar pt-BR, identidade visual, seleção de modelos e credenciais no build de desenvolvimento.
- ○ Concluir o aceite visual do painel Pleiades, pendente no último registro histórico.
- ○ Rever credenciais, configuração e comunicação externa do Rocket conforme o código efetivamente importado.

**Critério de conclusão:** cliente Rocket funcional contra o contrato externo, provas registradas e pendências conhecidas antes de um piloto.

## ○ v1.0 — Piloto e preparação de produção

**Objetivo:** preparar o uso institucional regular após a validação técnica e operacional.

**Previsão:** a definir; o plano antigo apontava produção até 2027, sujeita a replanejamento.  
**Milestone:** ainda não criado.

- ○ Definir piloto, empacotamento, atualização e suporte das instalações previstas.
- ○ Tratar configuração e segredos do cliente, atualização, rollback, homologação e documentação operacional do desktop.
- ○ Revalidar licenças e condições de distribuição do código e das dependências efetivamente usados.

**Critério de conclusão:** aceite institucional e operacional registrado, com versão publicada e procedimento de suporte.

## ○ Backlog — evolução da Biblioteca de Prompts

**Objetivo:** evoluir a biblioteca global de prompts depois do MVP, sem alterar o modelo de execução de tarefas nem bloquear a validação do Pleiades.

**Situação:** o MVP está concluído: prompts globais por usuário, seção no menu `+`, busca fuzzy, favoritos, recentes, variáveis com formulário dinâmico, editor visual e importação/exportação JSON. As melhorias abaixo ainda não foram iniciadas, exceto a recência, que já existe de forma básica. Consulte [Biblioteca de prompts e variáveis](docs/biblioteca-de-prompts.md).

- ○ **Filtro por tags no topo do menu `+`.** Exibir as tags usadas nos prompts e permitir combinar uma ou mais tags com a busca textual.
- ○ **Detecção de prompt duplicado ao salvar.** Avisar quando nome ou conteúdo já existirem, com opções de abrir o existente, salvar mesmo assim ou cancelar.
- ○ **Pré-visualização do prompt final antes de inserir.** Mostrar o conteúdo com as variáveis já substituídas e permitir revisar antes de enviar ao composer.
- ○ **Opcional — “Inserir e enviar” como ação secundária.** Inserir o prompt preenchido e disparar o envio em uma única ação, mantendo “Inserir” como padrão.
- ◐ **Opcional — indicação de “usado recentemente” e contagem de uso.** A ordenação por `lastUsedAt` e o grupo **Recentes** já existem; falta expor a contagem de usos e, se necessário, um indicador visual mais explícito.

**Critério de conclusão:** os filtros e a pré-visualização utilizáveis em pt-BR, sem regressão no fluxo atual de inserção; duplicatas e contagem cobertas por testes; comportamento opcional documentado.

## Fora do escopo atual

- Implementar, testar internamente ou operar o servidor e os nodes de inferência distribuída do projeto `pleiades` neste repositório.
- Expansão para outros órgãos, que exige avaliação própria.
- Uso ou derivação de componentes `ee/` sem decisão e cobertura institucional específicas.
- Reimplementação de recursos do legado que já tenham equivalente suficiente na base adotada.
