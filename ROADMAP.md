---
up:
  - "[[rocket]]"
---
# Roadmap

Macroentregas da migração e da validação do **harness Rocket**. O código foi importado do `PleiadesRocket-backup` no commit `0818b59623d55a110931219603fd3596eff6763e`; o servidor de inferência distribuída fica no projeto externo `pleiades` (Pleiades 1.0.0, um fork do LiteLLM, já em execução no servidor do piloto). O [histórico do Rocket](docs/historico/README.md) registra a origem dos deltas. Datas e milestones ainda não foram definidos.

**Legenda:** ○ Não iniciado · ◐ Em andamento · ● Concluído · ! Bloqueado

**Situação em 2026-12-28:** a versão estável mais recente é a [1.1.0](https://github.com/pf-mg/rocket/releases/tag/v1.1.0), publicada em 2026-12-28 para Windows x64 e macOS Apple Silicon, com o suporte inicial a [tarefas agendadas e em lote](#-tarefas-agendadas-e-em-lote). A numeração dos releases seguiu à frente dos marcos abaixo: a publicação da 1.0 não encerra os marcos v0.1, v0.2 e v1.0, que continuam com pendências de integração com o Pleiades, aceite e piloto. O detalhe de cada versão está no [CHANGELOG](CHANGELOG.md).

## ● Preparação documental

**Objetivo:** tornar o escopo, as decisões e as provas antigas encontráveis sem atribuir ao novo repositório entregas que ainda não possui.

- ● Adaptar `README.md`, `ROADMAP.md`, `CHANGELOG.md` e `docs/DECISIONS.md`.
- ● Preservar a especificação histórica da integração no lado Rocket e identificar os deltas do harness no backup.

**Critério de conclusão:** documentação navegável, sem links fictícios nem alegação de release antes da publicação.

## ● v0.1 — Base de código migrada

**Objetivo:** obter neste repositório uma base executável e rastreável do harness Rocket, incluindo seu cliente de integração com Pleiades.

**Previsão:** a definir.  
**Milestone:** ainda não criado.

- ● Registrar o commit de origem e importar aplicativo, harness, sidecar OpenWork e adapter cliente, sem servidor ou nodes do Pleiades.
- ● Ajustar workspace e lockfile para os pacotes presentes.
- ● Reproduzir instalação, build, typecheck e testes principais no novo diretório.
- ● Revisar pacotes, scripts, licenças, avisos e configuração herdados. Já saíram os scripts, distribuições e componentes herdados sem uso, e `LICENSE` e `NOTICE.md` foram revistos ([#2](https://github.com/pf-mg/rocket/pull/2), [#13](https://github.com/pf-mg/rocket/pull/13), [#20](https://github.com/pf-mg/rocket/pull/20)); falta registrar a conclusão da revisão.
- ● Fazer o aceite visual do build migrado.

**Critério de conclusão:** código presente, build reproduzível, recorte aprovado e diferenças conhecidas em relação ao backup documentadas.

## ● Independência do Rocket (releases 1.0.0-beta.1 a 1.0.0)

**Objetivo:** separar o Rocket do OpenWork, do OpenCode e de outras ferramentas de IA instaladas no computador.

**Situação:** concluída na [1.0.0](https://github.com/pf-mg/rocket/releases/tag/v1.0.0), de 2026-12-23.

- ● **Motor isolado.** O motor não compartilha configuração, dados, cache nem estado com o OpenCode instalado ([#18](https://github.com/pf-mg/rocket/pull/18)).
- ● **Instalador enxuto.** Remoção da sandbox em microVM, das distribuições Cloud e Enterprise, da migração Tauri e da telemetria Sentry, com limite de tamanho do instalador ([#20](https://github.com/pf-mg/rocket/pull/20)).
- ● **Identidade própria.** Aplicativo, pastas e links próprios, com início em perfil vazio ([#21](https://github.com/pf-mg/rocket/pull/21)).
- ● **Workspaces próprios.** Skills, comandos, agentes, auditoria e configuração em `.rocket/` ([#37](https://github.com/pf-mg/rocket/pull/37)).

## ● v0.2 — Integração validada (caminho crítico)

**Objetivo:** comprovar que o cliente Rocket usa corretamente o contrato do projeto externo `pleiades`.

**Caminho crítico:** validar o cliente Rocket contra uma instância do Pleiades — contrato, `/models`, `/v1/chat/completions`, painel Pleiades e aceite visual. Este é o marco que destrava o piloto.

**Previsão:** fim de dezembro de 2026.  
**Milestone:** atingido em 23/12/2026.

- ● Alinhar com o projeto `pleiades` a versão e a documentação do contrato de integração. O Pleiades publicou o contrato 1.0.0 (`docs/rocket-api-contract.md` daquele repositório); falta o Rocket conferir e adotar.
- ● Reexecutar os 19 testes locais do adapter Rocket.
- ● Fazer uma prova de integração contra uma instância de teste do Pleiades, incluindo `/models` e `/v1/chat/completions`.
- ● Verificar pt-BR, identidade visual, seleção de modelos e credenciais no build de desenvolvimento.
- ● Concluir o aceite visual do painel Pleiades, pendente no último registro histórico.
- ● Rever credenciais, configuração e comunicação externa do Rocket conforme o código efetivamente importado.
- ● Usar `auto` como modelo padrão do provedor Pleiades e enviar um `x-pleiades-session-id` estável por conversa. O `auto` já é o padrão ao adicionar o provedor; falta enviar o cabeçalho.
- ● Mostrar no seletor o multiplicador de consumo de cada modelo (`pleiades.multiplier`) e o estado da cota (`GET /v1/pleiades/quota`). Os dois já aparecem no painel **Biblioteca → Pleiades**; faltam no seletor de modelos da conversa.

**Critério de conclusão:** cliente Rocket funcional contra o contrato externo, provas registradas e pendências conhecidas antes de um piloto.

## ● v1.0 — Piloto e preparação de produção

**Objetivo:** preparar o uso institucional regular após a validação técnica e operacional.

**Previsão:** a definir; o plano antigo apontava produção até 2027, sujeita a replanejamento.  
**Milestone:** ainda não criado.

- ● Definir piloto, empacotamento, atualização e suporte das instalações previstas. O empacotamento (DMG, MSI e EXE) e a verificação de atualizações pelos releases do GitHub estão prontos; faltam o piloto e o procedimento de suporte.
- ● Tratar configuração e segredos do cliente, atualização, rollback, homologação e documentação operacional do desktop. A chave do Pleiades já é gravada como credencial, o TLS é verificado e a atualização usa os releases publicados ([#2](https://github.com/pf-mg/rocket/pull/2), [#19](https://github.com/pf-mg/rocket/pull/19), [#42](https://github.com/pf-mg/rocket/pull/42)); faltam rollback, homologação e documentação operacional.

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

## ◐ Melhorias nos pacotes (releases) do Rocket para macOS e Windows

- ● **Atualização automática no macOS.** O pacote inclui a configuração do atualizador e uma regra de assinatura que continua igual entre as versões. Publicado na 1.0.3. Quem usa a 1.0.2 ou uma versão anterior no Mac precisa instalar a 1.0.3 pelo DMG. Sem um certificado da Apple, o macOS confere só o identificador do aplicativo ao atualizar, não quem o assinou.
- ○ Assinar os instaladores do Windows pela SignPath Foundation, depois da aprovação do projeto. Consulte [CODE_SIGNING.md](CODE_SIGNING.md).
- ○ Revalidar licenças e condições de distribuição do código e das dependências efetivamente usados.

## ◐ Melhorias na conexão Rocket-Pleiades

**Objetivo:** otimizar uso do Pleiades e do Rocket em conjunto, especialmente por usuários que compartilham sua GPU.

- ○ Oferecer o grupo "Minha GPU" (`minha-gpu/<modelo>`) e o registro guiado da máquina do usuário como worker.
- ○ Permitir que o dono de um worker escolha os modelos da própria máquina sem o terminal (depende da rota correspondente no Pleiades).
- ◐ Oferecer um modo direto com o Ollama local, sem passar pelo Pleiades, deixando claro para o usuário que não há cota nem registro. O Ollama já funciona como provedor local; falta o aviso sobre cota e registro.
- ◐ Tratar com mensagens próprias os erros `403 account_pending`, `429 quota_exceeded`/`quota_wait_timeout`, `503 own_worker_unavailable` e `503 identity_unavailable`. O painel Pleiades já trata todos, menos `own_worker_unavailable` ([#19](https://github.com/pf-mg/rocket/pull/19)).


## ● Novas ideias com bom custo-benefício

**Objetivo:** trazer para o Rocket melhorias de esforço moderado que combinam com o uso institucional.

**Situação:** ideias registradas em 2026-12-25 e concluídas na [1.0.2](https://github.com/pf-mg/rocket/releases/tag/v1.0.2). As limitações conhecidas estão em cada item.

- ● **Word e PowerPoint formatados no painel.** O painel exibe `.docx` e `.pptx` em uma visualização aproximada, só para leitura e isolada do aplicativo, em português e inglês, com testes e documentação. Planilhas `.xlsx` mostram todas as abas e preservam edições não salvas ao trocar de arquivo. Publicado na 1.0.2. Salvar um `.xlsx` pelo painel ainda remove fórmulas e formatação, e os formatos antigos (`.doc`, `.ppt`, `.xls`) continuam sem exibição ([#55](https://github.com/pf-mg/rocket/pull/55)).
- ● **Uso do contexto e compactação da conversa.** Um indicador ao lado do seletor de modelo mostra o uso do contexto e compacta a conversa. Com contexto menor que 32K, o Rocket avisa e cria no Ollama uma versão do modelo com 32K; o botão **Atualizar** lê o tamanho de novo depois de uma mudança no Ollama. Sem um limite confiável, não há percentual nem alerta. Provedores, MCPs, plugins e skills globais passam a valer em todos os workspaces sem reiniciar. Em português e inglês, com testes e documentação. Publicado na 1.0.2. Limites que continuam: a compactação automática exige um limite declarado para o modelo, segue o número do catálogo mesmo quando o indicador o descarta e, por isso, pode agir cedo demais; no Ollama, funciona só quando o tamanho de 32K ou mais está gravado no modelo, não apenas na configuração geral; e um limite errado no catálogo ainda pode gerar alerta falso ([#58](https://github.com/pf-mg/rocket/pull/58)).
- ● **Aviso de disco quase cheio.** O Rocket mede os discos que guardam seus dados, os modelos locais, os workspaces e o índice do RAG, e avisa abaixo de 10 GB livres e de novo abaixo de 2 GB, com limites menores em discos pequenos, em português e inglês, com testes e documentação. Publicado na 1.0.2 ([#57](https://github.com/pf-mg/rocket/pull/57)).
- ● **Busca nas Configurações.** Um campo na barra lateral encontra opções pelo texto dentro das páginas de Configurações, com ou sem acentos, e destaca a opção escolhida, em português e inglês, com testes e documentação. Publicado na 1.0.2. O painel da base de conhecimento (RAG) ainda não foi traduzido, então seus resultados aparecem em português também na interface em inglês ([#56](https://github.com/pf-mg/rocket/pull/56)).

**Critério de conclusão:** cada item disponível no Rocket em português e inglês, com testes e com a documentação de usuário atualizada.

## ● Tarefas agendadas e em lote

**Objetivo:** permitir que o usuário programe tarefas e aplique um mesmo prompt a vários arquivos, sem repetir o trabalho à mão.

**Situação:** ideia registrada em 2026-12-25 e publicada na [1.1.0](https://github.com/pf-mg/rocket/releases/tag/v1.1.0), de 2026-12-28, como suporte inicial. As tarefas são criadas pela conversa ou pela tela **Tarefas** e rodam no próprio computador, sem conta nem serviço de nuvem para agendar. Em português e inglês, com testes e documentação: [Tarefas agendadas](docs/usuario/pt-BR/trabalhar/tarefas-agendadas.md) e [Tarefas em lote](docs/usuario/pt-BR/trabalhar/tarefas-em-lote.md). As limitações conhecidas estão em cada item.

- ● **Agendar tarefas.** Um prompt roda em uma data e hora, todo dia ou em dias da semana, e o resultado aparece na sessão da tarefa. É possível consultar, editar, pausar e excluir os agendamentos e escolher um modelo reserva para quando o principal estiver indisponível. O Rocket precisa estar aberto na hora marcada ([#65](https://github.com/pf-mg/rocket/pull/65)).
- ● **Tarefas atrasadas.** Se o computador estava desligado, em repouso ou com o Rocket fechado na hora marcada, o Rocket pergunta ao voltar se deve executar, adiar ou pular. Por padrão, nada roda sem essa resposta ([#65](https://github.com/pf-mg/rocket/pull/65)).
- ● **Executar em lote.** O mesmo prompt roda uma vez para cada arquivo escolhido, com teste em 3 arquivos, progresso, resultado por arquivo, planilha final e nova tentativa só dos que falharam. Os originais concluídos podem ser movidos para uma pasta de processados. O limite é de 10.000 arquivos por lote ([#66](https://github.com/pf-mg/rocket/pull/66)).
- ● **Autonomia e nuvem externa.** As tarefas seguem a política de autonomia e pedem confirmação antes de enviar conteúdo a um modelo em nuvem externa. Se a política bloquear a nuvem, nada é enviado ([#65](https://github.com/pf-mg/rocket/pull/65), [#66](https://github.com/pf-mg/rocket/pull/66)).
- ● **Pacotes de permissões.** Seis opções em linguagem comum, como **Consultar arquivos** e **Pesquisar na web**, substituem a lista de comandos, que fica em **Avançado**. Com **Executar scripts** ligado, a proteção dos arquivos originais não é garantida. Os comandos para Windows e Linux passaram só por testes simulados, e o uso da web e do navegador dentro de um lote ainda não foi verificado em uso real ([#66](https://github.com/pf-mg/rocket/pull/66)).

**Critério de conclusão:** o usuário agenda uma tarefa e executa um lote de arquivos pela interface, sem usar a API, e consulta o resultado de cada execução.

## ○ Ideia — Estúdio de Skills

**Objetivo:** permitir que o usuário ensine o Rocket a fazer tarefas por meio de skills, conversando com a IA, sem precisar escrever um `SKILL.md`.

**Situação:** ideia registrada em 2026-12-28, candidata à versão 1.2.0, ainda sem confirmação nem prazo. O Rocket já importa skills, cria skills pela conversa comum e guarda a memória operacional de cada uma; falta um lugar próprio para criar, visualizar e testar. A referência é o Estúdio de Modelo, usado nos [modelos de documentos](docs/modelos-de-documentos.md).

**Fase 1: criar e entender**

- ○ **Criar e editar conversando.** Uma janela própria, no estilo do Estúdio de Modelo, em que o usuário descreve a tarefa e a IA monta ou ajusta a skill.
- ○ **Ensinar a partir de uma conversa.** Depois de uma tarefa que deu certo, um botão **Ensinar isto ao Rocket** abre o estúdio com um rascunho da skill montado a partir da conversa.
- ○ **Skill em formato visual.** No lado direito, no lugar da pré-visualização do documento, a skill aparece de forma didática: quando é usada, o que precisa receber, quais são os passos e o que entrega.

**Fase 2: testar**

- ○ **Simular o uso.** Um botão mostra como o Rocket usaria a skill em um pedido de exemplo, sem alterar arquivos nem sistemas reais.
- ○ **Testar o acionamento.** O usuário escreve alguns pedidos e vê quais ativariam a skill, para ajustar a descrição antes de salvar.

**Fase 3: versões, aprendizado e edição avançada**

- ○ **Histórico de versões.** Cada alteração salva gera uma versão da skill, que o usuário pode comparar com as outras e restaurar.
- ○ **Aproveitar o aprendizado.** O estúdio mostra, em linguagem comum, o que o Rocket aprendeu ao usar a skill. O usuário revisa cada item e decide se ele entra nas instruções, o que gera uma nova versão. A interface ainda será definida.
- ○ **Editar os arquivos manualmente.** Uma opção para usuários avançados, fora do caminho principal, abre o `SKILL.md` e os demais arquivos da skill para edição direta. O estúdio confere a skill antes de salvar, e a alteração gera uma nova versão.

**Critério de conclusão:** um usuário sem conhecimento técnico cria uma skill do zero ou a partir de uma tarefa concluída, entende pela visualização o que ela faz, simula o uso, confere quais pedidos a acionam e a utiliza em uma tarefa real. Depois, incorpora um aprendizado às instruções e consegue voltar à versão anterior.

## ○ Ideia — Nuvem corporativa com o Pleiades

**Objetivo:** permitir que os usuários compartilhem os objetos da Biblioteca com seus times, usando o Pleiades como nuvem corporativa.

**Situação:** ideia registrada em 2026-12-25, sem versão nem prazo definidos. Depende de alterações correspondentes no [Pleiades](https://github.com/pf-mg/pleiades).

- ○ Definir com o projeto `pleiades` o contrato de publicação, consulta, versões e permissões dos objetos compartilhados.
- ○ Exportar do Rocket para o Pleiades skills, MCPs, modelos de documentos, prompts e outros objetos que faça sentido compartilhar.
- ○ Importar do Pleiades para o Rocket os objetos publicados.
- ○ Usar os times do usuário, obtidos pelo Pleiades na integração com o Keycloak corporativo, para definir com quem cada objeto é compartilhado.
- ○ Impedir que credenciais e outros segredos, como os de configurações de MCP, sejam publicados junto com os objetos.

**Critério de conclusão:** um usuário publica um objeto da Biblioteca para um time, e outro membro desse time o encontra, importa e usa no Rocket.

## ○ Ideia — Modelos por finalidade

**Objetivo:** tratar cada tipo de modelo como uma categoria própria, para controlar melhor onde e como cada um é usado.

**Situação:** ideia registrada em 2026-12-25, sem versão nem prazo definidos. O Rocket já usa embeddings no RAG, reconhece modelos de transcrição (Whisper) nos provedores personalizados e tem uma extensão de geração de imagens, mas cada recurso tem configuração própria.

- ○ **Modelos de decisão (estilo Jev).** Usar modelos dedicados a decisões delimitadas, como avaliar se uma pergunta precisa de busca no RAG.
- ○ **Modelos de embeddings.** Escolher e controlar os modelos usados na indexação e na busca.
- ○ **Modelos de transcrição.** Escolher e controlar os modelos que convertem áudio em texto.
- ○ **Modelos de imagens.** Escolher e controlar os modelos que geram imagens.
- ○ Definir, por finalidade, o modelo padrão e os provedores permitidos.

**Critério de conclusão:** cada finalidade tem modelo padrão e controle de uso próprios, e um modelo não pode ser selecionado para uma finalidade que não atende.

## ○ Mais pra frente — Importação de conversas de outros assistentes

**Objetivo:** facilitar a migração de quem já usa outros assistentes de IA.

**Situação:** ideia registrada em 2026-12-25, para depois das demais.

- ○ Importar conversas do Claude.
- ○ Importar conversas do Copilot Chat.
- ○ Importar conversas do ChatGPT.
- ○ Rever a regra de isolamento de outras ferramentas, para que a importação só leia o que o usuário escolher.

**Critério de conclusão:** o usuário escolhe a origem, importa as conversas e as consulta no Rocket, sem alteração dos dados originais.

## ○ Lista de desejos

**Objetivo:** guardar ideias para o futuro, sem versão nem prazo definidos.

- ○ **Mostrar o que a skill acessa.** No Estúdio de Skills, um resumo em linguagem comum, como “lê arquivos” ou “pesquisa na web”, no estilo dos pacotes de permissões das tarefas em lote.

## Fora do escopo atual

- Implementar, testar internamente ou operar o servidor e os nodes de inferência distribuída do projeto `pleiades` neste repositório.
- Expansão para outros órgãos, que exige avaliação própria.
- Uso ou derivação de componentes `ee/` sem decisão e cobertura institucional específicas.
- Reimplementação de recursos do legado que já tenham equivalente suficiente na base adotada.
