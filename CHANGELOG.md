---
up:
  - "[[rocket]]"
---
# Changelog

Registro das mudanças do Rocket. O [histórico](docs/historico/README.md) descreve o harness no backup; as implementações do servidor e dos nodes pertencem ao futuro projeto `pleiades`.

## Não lançado

### Idiomas

- **Quatro idiomas.** O app passa a oferecer inglês (Estados Unidos), português (Brasil), espanhol (Espanha) e chinês simplificado. Japonês, vietnamita, tailandês, francês, catalão e russo foram removidos.
- **Primeira abertura pelo idioma do sistema.** Se o idioma do sistema não for um dos quatro, o app abre em inglês (`en-US`). Quem tinha um idioma removido guardado volta ao idioma do sistema.
- **Só a diferença é guardada.** A escolha de idioma só fica gravada quando difere do idioma do sistema; escolher o idioma do sistema apaga a preferência.
- **Seletor com bandeiras.** A configuração de idioma mostra bandeira, sigla (`EN-US`, `PT-BR`, `ES-ES`, `ZH-CN`) e o nome na própria língua. Datas e números seguem o idioma escolhido e o atributo `lang` do documento passa a usar a etiqueta completa.
- **Modelo "Auto".** O modelo automático aparece como "Auto" nas listas e no seletor da caixa de mensagem. O identificador `auto` não muda.

## 1.1.0 - 2026-12-28

O Rocket ganha suporte inicial a **tarefas agendadas e em lote**: um prompt pode rodar sozinho na hora marcada, uma vez ou em dias repetidos, e pode ser aplicado a cada arquivo de uma pasta. A versão traz também os pacotes de permissão e corrige o painel de progresso.

### Destaque: tarefas agendadas e em lote

As tarefas são criadas na seta ao lado do botão de enviar ou na nova tela **Tarefas**. Rodam no próprio computador, sem conta nem serviço de nuvem para agendar, com modelos locais, da instituição ou, com a sua confirmação, em nuvem externa.

- **Tarefas agendadas.** O prompt roda em uma data e hora, todo dia ou em dias da semana. Cada execução tem conversa própria e um cartão com situação, duração, modelo usado e arquivos gerados. É possível executar na hora, pausar, editar e excluir. [Tarefas agendadas](docs/usuario/pt-BR/trabalhar/tarefas-agendadas.md).
- **Tarefas atrasadas.** Se o Rocket estava fechado ou o computador suspenso na hora marcada, ele pergunta na volta se deve executar, adiar ou pular. Por padrão, nada roda sem essa resposta.
- **Tarefas em lote.** O mesmo prompt roda uma vez para cada arquivo de uma pasta ou lista, até 10.000 por vez, agora ou em horário marcado. Dá para testar antes com 3 arquivos, pausar, continuar e repetir só os que falharam. No fim, a planilha `resultado.csv` reúne as respostas. [Tarefas com vários arquivos](docs/usuario/pt-BR/trabalhar/tarefas-em-lote.md).
- **Arquivos originais.** Nos lotes, os originais são somente leitura para o modelo por padrão. Mover os concluídos para **Processados** é opcional e pode ser desfeito.
- **Modelo reserva.** Assume quando o modelo principal fica indisponível. O cartão mostra quando e por que ele entrou.

#### Limitações deste suporte inicial

- O Rocket precisa estar aberto e o computador ligado na hora marcada e até o fim do lote.
- Em Windows e Linux, os comandos das tarefas passaram só por testes simulados. O uso da web e do navegador dentro de um lote ainda não foi verificado em uso real.
- Com **Executar scripts** ligado, a proteção dos arquivos originais não é garantida.

### Adicionado

- **Pacotes de permissão.** Seis opções em linguagem comum, como **Consultar arquivos** e **Pesquisar na web**, dizem o que o modelo pode fazer sozinho. Quando algo é bloqueado em uma tarefa, o cartão explica o motivo e oferece **Permitir e repetir**. A lista livre de comandos continua em **Avançado**, e quem já tinha uma configuração salva a mantém. [Autonomia e permissões](docs/usuario/pt-BR/trabalhar/autonomia-e-permissoes.md).
- **Bloqueios explicados na conversa.** Nas conversas autônomas, uma operação negada aparece com o motivo e um atalho para as permissões.

### Corrigido

- **Painel de progresso parado.** O painel podia voltar a uma lista antiga de etapas durante a execução, e alguns modelos criavam a lista e não a atualizavam mais. Agora o painel mantém a lista mais recente, e o Rocket lembra o modelo de atualizar as etapas a cada cinco ferramentas usadas sem atualização.

## 1.0.4 - 2026-12-26

O agente passa a navegar só no navegador do Rocket por padrão. A versão também corrige o menu dos arquivos citados na conversa, a abertura de novas abas e o interruptor da base de conhecimento.

### Adicionado

- **Navegação só no Rocket, com troca na conversa.** O agente passa a navegar só no navegador do Rocket por padrão. Uma linha na conversa permite liberar um navegador externo ou voltar atrás, mesmo durante a execução. A escolha vale para aquela conversa a partir da próxima ação. [Execução autônoma](docs/execucao-autonoma.md).

### Corrigido

- **Novas abas abrem no Rocket.** Links e janelas abertos por uma página do navegador embutido iam para o navegador padrão do sistema, sem login e sem aviso ao agente. Agora abrem como abas da mesma conversa, e o agente recebe a aba nova.
- **Interruptor da base de conhecimento.** A bolinha aparecia à direita com o RAG desligado e saía da trilha com ele ligado. Agora fica dentro da trilha nas duas posições, na criação do workspace e no painel do RAG na conversa.
- **Menu dos arquivos citados na conversa.** As opções não faziam nada quando o nome do arquivo tinha espaços ou acentos codificados no link, ou quando o arquivo estava fora do workspace. Agora elas funcionam nos dois casos, o menu aparece no idioma do aplicativo sem ser cortado pela borda, e um aviso aparece quando o arquivo não pode ser aberto. **Abrir no painel** aparece só para arquivos do workspace.

## 1.0.3 - 2026-12-25

Correção da atualização automática no macOS. No Windows, não há mudanças no aplicativo.

### Corrigido

- **Atualização automática no macOS.** O aplicativo passa a incluir o `app-update.yml`, sem o qual a atualização falhava com erro `ENOENT`, e uma regra de assinatura que continua igual entre as versões, para o macOS aceitar a troca. Quem usa a 1.0.2 ou uma versão anterior no Mac precisa instalar a 1.0.3 pelo DMG; as versões seguintes podem ser instaladas pelo próprio Rocket.

## 1.0.2 - 2026-12-25

Atualização com uma correção de segurança na pré-visualização de HTML, exibição de Word e PowerPoint, controle do contexto da conversa e configurações globais que valem em todos os workspaces.

### Segurança

- **Pré-visualização de HTML isolada.** Um arquivo HTML aberto no painel não alcança mais o aplicativo nem os recursos do computador. Páginas que usam `localStorage` ou cookies podem não funcionar na pré-visualização.

### Adicionado

- **Word e PowerPoint no painel de arquivos.** Arquivos `.docx` e `.pptx` abrem formatados, só para leitura e isolados do aplicativo.
- **Todas as planilhas do Excel.** O painel mostra uma aba para cada planilha de um `.xlsx`.
- **Busca nas Configurações.** Um campo na barra lateral encontra opções pelo texto das páginas, com ou sem acentos, e leva até a opção escolhida.
- **Aviso de disco quase cheio.** O Rocket avisa quando resta pouco espaço nos discos que guardam seus dados, os modelos locais, os workspaces e o índice do RAG.
- **Uso do contexto e compactação da conversa.** Um indicador ao lado do seletor de modelo mostra quanto do contexto foi usado e permite compactar a conversa, também pelo comando `/compact`.
- **Contexto maior no Ollama.** O Rocket avisa quando o contexto do modelo tem menos de 32K e cria uma versão com 32K por um botão. O botão **Atualizar** lê o tamanho de novo depois de uma mudança no Ollama.
- **Fechar todos os arquivos.** Um botão na barra de abas fecha de uma vez os arquivos abertos e avisa antes de descartar alterações não salvas.
- **Nome do workspace na criação.** A janela de criação permite escolher o nome do workspace, que começa igual ao da pasta. A tela de boas-vindas usa a mesma janela.
- **Janela lembrada.** O Rocket reabre no tamanho e na posição em que foi fechado, inclusive maximizado.
- **Computador acordado durante as tarefas.** O computador não entra em repouso enquanto um agente trabalha. A opção vem ligada e pode ser desligada em **Configurações → Preferências → Energia**.
- **Tela de recuperação.** Quando a interface falha, o Rocket mostra uma tela com **Recarregar** e os detalhes técnicos para copiar, em vez de uma janela em branco.
- **Dispensar pergunta.** O cartão de pergunta do agente ganhou o botão **Dispensar**. O agente para e espera a próxima mensagem.

### Alterado

- **Propriedades de arquivos Markdown.** O frontmatter YAML aparece em uma seção **Propriedades**, fechada por padrão, em vez de virar um título.
- **Descrição do RAG.** Os textos sobre os tipos de arquivo indexados agora citam Markdown.
- **Electron.** Atualizado da versão 43.2.0 para a 43.10.1.

### Corrigido

- **Limite de contexto presumido.** Sem um limite confiável, o Rocket não mostra percentual nem alertas de contexto. A atualização de modelos de um provedor deixou de usar o tamanho máximo da resposta como se fosse o contexto.
- **Skills de um só workspace.** Skills, comandos e agentes criados em um workspace passam a aparecer nele depois da recarga, sem reiniciar o Rocket.
- **Textos dos provedores.** As telas do Ollama, do Pleiades e de provedores próprios agora dizem que os modelos valem para todos os workspaces.
- **Provedores, MCPs e skills em todos os workspaces.** O que se configura para todos os workspaces, como o Ollama, passa a valer também nos que já estavam abertos, sem reiniciar o Rocket e sem interromper conversas em andamento.
- **Compactação automática em repetição.** O Rocket interrompe a compactação automática quando ela não consegue liberar espaço.
- **Edições de planilha perdidas.** Trocar de aba mantém as edições não salvas de uma planilha, e fechar a aba pede confirmação.
- **Planilhas com o mesmo nome.** Arquivos de mesmo nome em pastas diferentes podiam mostrar o conteúdo um do outro quando o Rocket não sabia a data de modificação deles.
- **Planilhas perdidas ao salvar.** Salvar um `.xlsx` pelo painel deixou de descartar as planilhas além da primeira.
- **Horas acumuladas do Excel.** Células de duração, como 36 horas, aparecem como `36:00:00`, e não mais como uma data de 1900.
- **Horários na conversa.** Horários como `14:18:07` deixaram de ser trocados por emoji.
- **Quebras de linha nas respostas.** Uma quebra de linha simples nas respostas do agente é mantida.

## 1.0.1 - 2026-12-24

Atualização de manutenção com melhorias nas configurações, classificação de provedores internos e correção do gate de atualização.

### Adicionado

- **Resolução DNS para provedores internos.** Hostnames internos, como servidores da rede institucional, agora são resolvidos para verificar se apontam para endereços privados e deixam de ser classificados como nuvem externa.
- **Telas de conexão de provedores em português.** O modal de conexão, a seleção de provedor no onboarding e os avisos do Rocket Models foram internacionalizados para pt-BR.

### Alterado

- **Configurações → Avançado em português.** A página foi traduzida para pt-BR e o painel **Servidor da organização** foi removido.
- **Biblioteca em Configurações.** A aba Biblioteca foi movida da seção Workspace para a seção Global.
- **Prompts.** O rótulo **Biblioteca de Prompts** foi renomeado para **Prompts** em Configurações.

### Corrigido

- **Gate de atualização.** A verificação de atualizações deixou de depender do metadado legado do Den; agora usa os releases publicados no GitHub e a política de versões da organização.

## 1.0.0 - 2026-12-23

Primeira versão estável do Rocket Desktop para Windows e macOS. Reúne as mudanças das versões beta e as quatro etapas de independência: motor isolado, instalador enxuto, identidade própria e workspaces próprios.

### Notas da versão: Rocket com identidade própria
Esta versão separa o Rocket das outras ferramentas de IA instaladas no computador. Leia a seção **Ao atualizar** antes de instalar.
#### Ao atualizar
- **O Rocket começa do zero.** Esta versão não aproveita nada de versões anteriores nem de outras ferramentas. Ao abrir pela primeira vez, o perfil está vazio e você precisa configurar de novo os provedores de IA, o Pleiades e os workspaces. As sessões das versões anteriores não aparecem.
- **Nada é apagado nem alterado.** O Rocket não mexe nas pastas antigas. Elas continuam no computador e o Rocket não as lê.
- **Pastas que você pode apagar à mão.** Se você testou versões anteriores do Rocket e não precisa mais daqueles dados, pode apagar estas pastas no Windows:
  - `%APPDATA%\com.differentai.openwork`
  - `%APPDATA%\openwork`

  Apague somente se você não usa o OpenWork, porque o OpenWork guarda os dados dele nessas mesmas pastas. Não apague `~\.config\opencode` nem outras pastas do OpenCode ou do Claude Code: elas não pertencem ao Rocket.
- **Onde ficam os dados agora.** Na pasta `%APPDATA%\Rocket`. O identificador do aplicativo passou a ser `com.github.pf-mg.rocket` e os links do Rocket usam `rocket://`. O Rocket não responde mais a links `openwork://`.
#### Novidades
- **Workspaces em .rocket/.** Skills, comandos, agentes, auditoria e a configuração do workspace ficam na pasta .rocket/ dentro do projeto. Criar um workspace não cria mais .opencode/ nem .claude/.
  - **O formato dos workspaces mudou.** Skills, comandos e agentes que ficavam em .opencode/ num workspace antigo não aparecem mais. Para continuar usando, copie esses arquivos para as pastas equivalentes em .rocket/ (skills/, commands/ e gents/).
- **Configuração de projeto de outras ferramentas é ignorada.** Se o repositório tem opencode.json, .opencode/, .claude/, CLAUDE.md ou .agents/, o Rocket abre normalmente, não lê esses arquivos e não os altera. Você pode usar o mesmo repositório no Rocket e em outra ferramenta sem que uma interfira na outra.
- **Exportação de workspace sem configuração de outras ferramentas.** O arquivo exportado leva a pasta .rocket/ e os seus arquivos, e deixa de fora opencode.json, .opencode/, .claude/, CLAUDE.md e .agents/.
- **Skills do Rocket reconhecidas e encerramento seguro da busca em documentos.** A Biblioteca lista as skills de .rocket/skills e o Rocket encerra o RAG sem deixar processos abertos ao sair.
- **Indexação de documentos sem repetição.** O RAG deixou de reindexar os mesmos arquivos em loop e mostra o progresso por trecho. O processo de embeddings encerra com segurança ao fechar o Rocket.
- **Links de arquivos fora do workspace.** Links para arquivos que ficam fora da pasta do workspace abrem corretamente.
- **Menus legíveis no tema claro.** Os menus suspensos recuperaram o contraste no tema claro.
- **Documentação com imagens no GitHub.** Os guias de instalação e uso passaram a usar caminhos relativos e ganharam capturas de tela do app e do instalador do Windows.- **Motor isolado.** O Rocket não lê nem grava configuração, sessões e skills do OpenCode, do OpenWork, do Claude Code nem da pasta `agents` do usuário. Uma configuração do OpenCode que o Rocket não entende não impede mais que ele abra.
- **Motor só do pacote.** O Rocket usa apenas o motor que vem no instalador. Ele não procura nem instala outro OpenCode no computador. Se o motor não estiver no pacote, o Rocket avisa que a instalação está incompleta e pede para reinstalar.
- **Redefinir só afeta o Rocket.** A opção de redefinir apaga apenas os dados do próprio Rocket.
- **Erro de configuração com explicação.** Quando uma configuração é inválida, o Rocket mostra o que está errado em vez de falhar sem aviso.
- **Menos código e instalador menor.** Foram removidos a sandbox em microVM, as distribuições Cloud e Enterprise, a migração do formato Tauri e a telemetria Sentry. Nada disso era entregue aos usuários.
#### Corrigido nesta versão
- **Chave do Pleiades gravada como credencial.** A chave do Pleiades passa a ser guardada como credencial do provedor, e não mais como configuração comum.
#### Ollama local
- **Contexto padrão de 4K.** Em computadores com menos de 24 GB de VRAM, o Ollama usa por padrão um contexto de 4K. É pouco para tarefas com vários arquivos e o modelo pode esquecer partes da conversa.
- **Recomendação.** No app do Ollama, aumente o contexto para 64K. Contextos maiores usam mais memória e deixam o modelo mais lento. Se o computador não aguentar, reduza o valor aos poucos.
### Adicionado

- **Tela inicial com identidade própria do Rocket.** A superfície principal usa um branco levemente quente, os cartões de sugestão ganharam ícones discretos em âmbar e os estados de foco e envio no compositor assumem o acento dourado do Rocket. O checklist **Comece por aqui** agora mostra o progresso (por exemplo, 1/9) com uma barra fina em âmbar. O canto superior direito da barra de título ganhou um seletor visual de tema com **Sistema**, **Claro** e **Escuro**. O tema escuro acompanha a mesma superfície quente, mantendo a aparência nativa do macOS. Os menus suspensos preservam o contraste correto no tema claro.

- **Aviso de envio para nuvem externa no primeiro prompt.** Antes do primeiro envio usando um modelo de provedor externo, o compositor abre um diálogo em destaque laranja explicando que o prompt, os anexos e o contexto do workspace serão enviados para fora deste computador e da rede institucional, identificando o provedor e o modelo. O diálogo indica o seletor de modelo, **Configurações → Provedores de IA** e os tutoriais de provedores e do Ollama, além de permitir trocar o modelo sem enviar. A confirmação vale para a instalação e não interrompe envios seguintes; modelos locais e do Pleiades não exibem o aviso. Documentação de primeira tarefa e autonomia atualizada em português e inglês.

- **Boas-vindas flutuante e tours guiados pelos menus.** Ao abrir o Rocket com um workspace já existente, uma tela flutuante de boas-vindas aparece uma vez antes do tour essencial, com opção de pular o tour. Os atalhos do **Comece por aqui** passaram a iniciar o tour nos menus correspondentes (Biblioteca ou Configurações), destacar o item específico e só então abrir a tela de Pleiades, RAG, modelos de documentos ou prompts. Também foram adicionados tours para criar um workspace, iniciar uma sessão de IA, configurar provedores externos e configurar o provedor local Ollama.

- **Árvore de arquivos com tooltip e painel redimensionável, e visualizador PDF próprio.** Na árvore do workspace, passar o cursor sobre um arquivo ou pasta mostra o nome completo, o diretório, o tamanho e a data de modificação; o painel lateral agora abre mais largo (200 px), pode ser redimensionado pelo separador (arrastar, teclas de seta ou duplo clique para voltar ao padrão) e guarda a largura escolhida. O visualizador de PDFs deixou o visualizador embutido do Chromium e passou a renderizar páginas com PDFium em WASM carregado sob demanda, com barra compacta, navegação por página, zoom e ajuste à largura por padrão, páginas renderizadas apenas quando visíveis e sem margens internas ou miniatura lateral desperdiçando espaço. O typecheck, o build do app e os testes da árvore e do painel passaram.

- **Hint para visualizador PDF embutido no SEI.** Documentos externos carregados no visualizador PDF do Chromium (barra de ferramentas fora do DOM) agora geram `hints: [{ code: "embedded_pdf_viewer", viewer, download }]` na observação, no recibo de `browser_act` e no `browser_extract`. `download` aponta a seta de baixar no viewport principal; um clique por coordenada nesse ponto dispara o download da aba, que segue o fluxo normal de captura e `browser_download`. Smoke nativo cobre observação, clique e gravação de um PDF local em iframe.

- **Guardas do navegador configuráveis por domínio, com editor em Configurações.** `browser-guards.mjs` deixou de ter constantes fixas: os perfis vêm de `DEFAULT_BROWSER_GUARD_CONFIG` (SEI em `sei5.example.test`/`sei*.example.test`) e de `browser-guards.json` em `userData` ou `OPENWORK_BROWSER_GUARDS_FILE`. Cada perfil define domínios com `*`, path e parâmetro de ação, padrões de ações mutantes e fora de limite, termos de rótulo bloqueados, mensagens com `{action}`/`{term}`/`{host}` e hints de observação (`titlePrefix`, `selector`, `color`, `code`, `message`); o aviso `sei_process_not_shared` também vem da configuração. O arquivo existente é a configuração inteira (sem herdar perfis omitidos); ausente, inválido ou com perfil rejeitado cai nos padrões com aviso, nunca desliga as guardas. Em **Configurações → Permissões → Guardas do navegador**, uma lista de domínios (Adicionar, Editar, Excluir) abre à direita um editor JSON com coloração de sintaxe; Salvar valida, grava atomicamente e aplica na hora às próximas ações, e Restaurar padrões apaga o arquivo. IPC `browserGuards:get/save/reset` no preload e painel; o arquivo fica fora do workspace. [Execução autônoma](docs/execucao-autonoma.md).

- **Aviso automático de processo não compartilhado no SEI.** Quando os rótulos da árvore estão em `rgb(204, 158, 128)` (links inertes `about:blank`), `browser_observe`, o recibo de `browser_act` e `browser_extract` trazem `hints: [{ code: "sei_process_not_shared" }]` e um `notice` mandando registrar `PROCESSO_NAO_COMPARTILHADO` e seguir para o próximo documento. Também bloqueia páginas de configuração do SEI (`usuario_configurar`, `usuario_alterar`, `infra_configurar`) e cliques em controles com “Configurações/Configurar”. O smoke nativo cobre o aviso e o bloqueio.

- **Iframes observáveis e guarda de ações destrutivas do SEI.** `browser_observe` e `browser_act` passaram a percorrer iframes de mesma origem: a árvore, a barra e os formulários do SEI agora aparecem com `ref`, papel e nome — inclusive ícones `<img title>` dentro de links — e as coordenadas são traduzidas entre frame e área visível. Isso elimina o clique por coordenada em ícone adivinhado que abria “Alterar Registro de Documento Externo”. Nas abas controladas pelo agente, navegações para ações mutantes do SEI (`documento_alterar*`, `documento_excluir*`, `documento_assinar*`, `documento_tramitar*`, `documento_cancelar*`, `procedimento_concluir*`) são bloqueadas na página e em qualquer frame, e cliques em controles com texto/título/alt Salvar, Atualizar, Assinar, Concluir, Tramitar, Cancelar, Excluir ou Alterar são recusados com `protected_action`, inclusive por coordenada. Abas da pessoa continuam normais. Testes unitários, de painel e um smoke nativo em Electron com iframes e ações bloqueadas passaram.

- **Reuso de aba por site no `browser_open`.** Se a conversa já tem uma aba no mesmo site (mesma origem), `browser_open` navega essa aba em vez de abrir outra; `newTab: true` força uma aba separada. Isso evita que sistemas como o SEI, que rejeitam uma segunda aba ou invalidam CSRF da aba autenticada, quebrem quando o agente chama `browser_open` com uma URL diferente. `browser_navigate` continua igual. [Execução autônoma](docs/execucao-autonoma.md).

- **Pasta temporária autorizada em todas as sessões.** `/tmp` no macOS e Linux e `%TEMP%` no Windows passam a entrar automaticamente em `allowedDirectories` de toda política de autonomia, inclusive políticas já gravadas, e no allowlist de `external_directory` do engine. Em macOS, `/tmp` e `/private/tmp` são aceitos. O uso pretendido é rascunho: artefatos e downloads do navegador continuam restritos ao workspace. Como `/tmp` é gravável por outros usuários locais, dados sensíveis não devem ficar ali.

- **Instrução global de planilhas mais rígida.** O prompt de planilhas passou a proibir descompactar o `.xlsx`, interpretar `xl/sharedStrings.xml`, `xl/worksheets/*.xml` ou o contêiner ZIP para ler células, intervalos, mesclagens e cabeçalhos, e a proibir gravar extratos ou JSON intermediário em `/tmp` ou fora do workspace. A criação da pasta de destino também deixou de sugerir shell. Rascunhos ficam em `data/tmp/` dentro do workspace.

- **Downloads do navegador capturados em diretório autorizado.** A navegação autônoma deixou de depender do diálogo nativo de salvar arquivo ao baixar um PDF ou anexo. Em abas abertas pelo agente, o Rocket intercepta o download na sessão do navegador, grava em staging próprio e a nova ferramenta `browser_download` move o arquivo para um caminho absoluto dentro do workspace, sem sobrescrever destino existente. O destino é validado contra as raízes locais registradas, componentes simbólicos são recusados e a cópia usa descritor verificado por dispositivo e inode; uma cópia incompleta não deixa artefato vazio. Abas abertas pela pessoa e não usadas pelo agente continuam com o diálogo normal, cada aba guarda no máximo quatro capturas e o staging é apagado ao fechar a aba. Nenhuma listagem de arquivos é exposta ao agente. Testes de captura, colocação segura, painel e plugin passaram.

- **Execução autônoma no compositor.** O modo `Supervised`, `Semi-autonomous` ou `Fully autonomous` agora é escolhido na própria caixa de prompt, ao lado do modelo, e vale para a sessão corrente. O próprio seletor muda para bege/ouro no modo semiautônomo e vermelho no totalmente autônomo, voltando ao estilo neutro no supervisionado. O antigo callout de origem externa foi substituído por um ícone de ajuda dentro da pílula “Nuvem externa”. **Configurações → Permissões** passou a definir apenas o padrão e a política pré-autorizada de diretórios, operações e artefatos. O servidor aplica a política por sessão no plugin `permission.ask`, sem ampliar decisões `deny` do engine. A política também é gravada em uma cópia global para o engine encontrá-la, e pastas internas de modelos, skills, apps e MCPs deixam de ser tratadas como externas. A opção de perguntas passou a responder automaticamente com a primeira opção (a recomendada), em vez de esperar uma pessoa. Permissões e perguntas pendentes também podem ser resolvidas pela política da sessão no app, como rede de segurança para o modo totalmente autônomo; perguntas usam a primeira opção recomendada. Os padrões de shell permitidos voltaram a ser editáveis em Configurações → Permissões quando a operação de comandos está autorizada. A execução em lote continua disponível pela API e pela orquestração persistida, com validação de PDF, XLSX, DOCX, PPTX, CSV, HTML, JSON, imagens e texto. [Execução autônoma](docs/execucao-autonoma.md).

- **Fundações de modelos de documentos.** Novo pacote `@openwork/document-templates` com validação de manifesto, contrato de slots, dados de exemplo, renderizador determinístico, Markdown e sanitização de HTML/CSS. O servidor ganhou caminhos para `.opencode/templates` e para o escopo global, capacidade `templates`, eventos de reload sem reconstrução do motor e API de inventário/leitura/atualização/duplicação/exclusão/catálogo/render. Testes unitários, e2e e o core do servidor passaram.

- **Estúdio de modelos de documentos.** A Biblioteca ganhou a seção **Modelos**, com criação e edição por prompt em uma janela flutuante própria. O servidor mantém rascunhos isolados, faz upload de arquivo de exemplo, extrai referência de texto/PDF/Office, valida, pré-visualiza com dados genéricos e aplica de forma atômica. A edição usa o agente oculto `template-designer`, com fence de ferramentas e caminhos, streaming SSE e seletor de modelo. O build do app, o typecheck e os testes de estúdio, fence, renderização e core passaram.

- **Exportação e importação de modelos de documentos em ZIP.** A Biblioteca ganhou exportação por card e importação por arquivo `.zip`, no escopo selecionado. O pacote exportado usa uma pasta com o slug, inclui o arquivo de referência e não inclui `preview/`. A importação valida manifesto e caminhos, rejeita symlinks, ZIP criptografado, travessia de diretório e compressão suspeita, e resolve conflitos de slug com sufixo `-2`, `-3`.

- **Importação local de skills.** A seção **Skills** da Biblioteca ganhou a ação **Importar skill local**, que aceita uma pasta ou um `.zip` com `SKILL.md` e arquivos de apoio. O nome é editável antes da importação, conflitos pedem outro nome, e a importação é feita no escopo atual da Biblioteca (workspace ou global). O ZIP é validado no processo principal, com limites de tamanho e rejeição de caminhos inseguros e symlinks.

- **Workspace arquivado.** O menu `...` do workspace ganhou **Arquivar workspace** e **Desarquivar workspace**. Arquivar é não destrutivo: o workspace sai da lista principal e aparece em uma única seção **Arquivados** colapsável no fim da sidebar, junto com as sessões arquivadas. Ícones de pasta e de conversa diferenciam os dois tipos, e o cabeçalho mostra a contagem de cada um. Os workspaces arquivados entram recolhidos, mesmo quando selecionados, e podem ser expandidos individualmente. O timestamp `archivedAt` é persistido no servidor e no desktop, e o campo é opcional, portanto workspaces antigos seguem ativos.

- **Visualizador de JSON e XML em árvore nos artefatos.** Arquivos `.json`, `.jsonc` e `.xml` podem alternar entre **Árvore** e **Código**. A árvore expande e recolhe nós, busca chaves/valores, copia caminhos JSONPath/XML e valores, e cai para o modo Código quando o arquivo é inválido ou grande demais.

- **Painéis laterais mais largos.** Biblioteca, artefatos e navegador passam a abrir com 480 px por padrão e largura mínima de 420 px, alinhados à largura mínima já usada pela Biblioteca.

- **Editor visual de variáveis nos prompts.** O editor detecta `{{variavel}}` e permite configurar tipo (texto, texto longo, número, seleção ou sim/não), rótulo, opções, obrigatoriedade e valor padrão sem decorar a sintaxe. A sintaxe avançada continua aceita.

- **Biblioteca global de prompts.** O menu `+` do composer ganhou a seção **Prompts**, com busca fuzzy, favoritos, recentes e inserção no cursor. Prompts ficam disponíveis em todos os workspaces, aceitam variáveis `{{nome}}` simples e podem ser salvos a partir do texto atual do composer ou de uma mensagem do usuário. A gestão fica em **Configurações → Biblioteca de Prompts**, com edição, duplicação, exclusão, favoritos e importação/exportação JSON.

- **Melhorias da Biblioteca de Prompts.** O seletor ganhou filtros por tag, pré-visualização do prompt final com variáveis preenchidas, ação **Inserir e enviar**, contagem de usos e recência. Ao salvar, nomes ou conteúdos duplicados geram um aviso com opção de salvar mesmo assim.

- **Ações de qualidade de vida na conversa e nos artefatos.** As respostas podem ser copiadas como Markdown ou exportadas em Markdown, HTML e PDF pela impressão do sistema. A barra da resposta ganhou regeneração, o bloco de código pode ser salvo com a extensão da linguagem, as tabelas renderizadas ganharam exportação CSV e o modo foco oculta a barra lateral e o painel lateral. As notificações nativas passaram a respeitar pt-BR e podem ser filtradas por tipo de evento. O app compilou, o typecheck passou e os testes novos e os principais testes de sessão e Markdown passaram.

- **Exportação e salvamento de diagramas Mermaid.** O bloco Mermaid na conversa e nos artefatos copia o diagrama como PNG, baixa PNG/SVG e salva a fonte `.mmd`, o PNG e o SVG em uma pasta própria em `diagrams/`, abrindo o artefato no painel. Os rótulos e as mensagens do bloco foram localizados em pt-BR e inglês. Os 42 testes de Markdown passaram e o build do app foi concluído.

- **Suporte a GraphViz nos diagramas.** Cercas `dot`, `graphviz`, `gv` e fontes DOT sem linguagem são renderizadas offline com `@viz-js/viz` (WASM) no mesmo bloco de diagrama do Mermaid, com alternância entre renderizado e fonte, cópia como PNG, download PNG/SVG e salvamento da fonte `.gv` em `diagrams/`. O tema escuro recebe cores padrão legíveis, o SVG é sanitizado antes de entrar no DOM e a exportação HTML/PDF por impressão preserva o diagrama renderizado. O prompt do agente passou a sugerir GraphViz para grafos de relacionamento e cadeias de evidência densos.

- **Instalador próprio para macOS Apple Silicon.** O DMG instala o Rocket com a identidade `com.github.pf-mg.rocket` e instalação manual, sem feed de atualização de outros projetos.














- O botão **Cancelar espera** preserva a trava do volume mesmo quando o guest encerra no momento do clique. Antes de concluir a recuperação, o Rocket confirma se houve um clique e desativa o botão. No Rocket.app empacotado para macOS Apple Silicon, o clique com o guest ainda ativo e o clique no momento da confirmação da parada preservaram a trava. A abertura seguinte recuperou os dados do volume original nos dois casos.




- A recuperação registra a identidade nativa do guest antes de tentar retomá-lo ou pará-lo. Em caso de falha, preserva a instância e a trava do volume para reavaliar o mesmo guest na próxima abertura. No Rocket.app empacotado para macOS Apple Silicon, os ensaios com falhas injetadas na retomada e na parada normal confirmaram o bloqueio e a recuperação posterior dos dados no mesmo volume.



- Validada no Rocket.app empacotado a recusa de retomada quando um guest tardio apresenta identidade diferente da reserva ou está pausado, sem parada confirmada. Nos dois ensaios o guest permaneceu presente e a reserva e o volume foram preservados.





- O modo obrigatório agora é renderizado pelo aplicativo React principal do Rocket. A configuração local seleciona uma interface de conversa restrita e mantém o preload dedicado, o bloqueio de navegação e rede do renderer e a ausência de IPCs de terminal, navegador e automação.
- Um supervisor encerra a engine que iniciou quando perde a conexão com o Rocket. A recuperação verifica que servidor, supervisor e engine anteriores terminaram antes de recuperar o volume. No Rocket.app local para macOS Apple Silicon, uma conversa com modelo simulado passou e o mesmo volume reabriu após encerrar o Rocket abruptamente, sem reiniciar o computador.


- O bloqueio do histórico agora identifica a inicialização do sistema em macOS e Linux. Após reiniciar o computador, o servidor pode reabrir o volume existente com verificação de propriedade. Uma trava da inicialização atual continua impedindo a abertura após queda, e travas antigas sem identificação continuam exigindo tratamento explícito.


- Testes do driver experimental verificam que uma parada malsucedida não causa destruição forçada e que uma identidade antiga não destrói um guest substituto; estados inseguros passam a ser classificados como inválidos. A recuperação de volumes, a transferência segura e a integração ao aplicativo permanecem pendentes.
- Nova prova de volume nomeado em disco: no macOS Apple Silicon, após parada normal do primeiro guest antes de sua destruição, um segundo guest leu o arquivo persistido. A destruição forçada anterior não preservou o arquivo no ensaio; recuperação após falha e integração do ciclo de vida ainda não foram validadas. Transferência segura, bloqueios e ativação no aplicativo continuam pendentes.
- Documentação inicial do harness Rocket adaptada ao estado da migração: painel do projeto, roadmap, decisões e este changelog.
- [Especificação histórica do adapter Rocket](docs/historico/rocket-etapa3.md) e [índice dos deltas relevantes](docs/historico/README.md).

### Alterado

- **Instalador menor.** O pacote deixou de incluir componentes que não eram usados, como a sandbox em microVM, a telemetria e bibliotecas nativas de outras plataformas. O DMG público caiu de cerca de 495 MB para cerca de 192 MB.

- **Modo padrão de execução agora é Supervisionado.** Novos workspaces começam com `defaultMode: "supervised"`; a caixa de prompt inicia em **Supervisionado** e o usuário pode escolher semiautônomo ou totalmente autônomo por sessão ou alterar o padrão em **Configurações → Permissões**. Configurações de autonomia já salvas em workspaces existentes permanecem como estão.

- **Menu “Nova tarefa” renomeado para “Nova sessão de IA”.** O botão principal da barra lateral, o atalho de nova sessão em cada workspace, a paleta de comandos, o tour de início de sessão e a documentação passaram a usar **Nova sessão de IA**, com o ícone de bolha de conversa com `+`. A caixa de mensagem passou a exibir o placeholder **Pergunte ao Rocket**. Isso alinha o vocabulário ao conceito de sessão e evita confusão com Automações e tarefas agendadas.

- **Ícones no topo do DMG do macOS.** O DMG do Rocket passou a abrir com uma janela de 540×300 e os ícones do Rocket e de Aplicativos em `y: 110`, acompanhados pela seta do plano de fundo ajustada à nova posição.


- Links dos projetos [Pleiades](https://github.com/pf-mg/pleiades) e [Rocket-Web](https://github.com/pf-mg/rocket-web) atualizados para a organização `pf-mg` no README em português e inglês e nas páginas institucionais do site.
- Repositório migrado para o GitHub em [pf-mg/rocket](https://github.com/pf-mg/rocket); o endereço anterior do GitLab foi descontinuado.

### Corrigido

- **Rótulo de origem OpenWork restaurado no topo da barra lateral.** O pequeno link ao lado do nome do aplicativo voltou a exibir **OpenWork** e abre o popover com a origem do projeto; o título **Rocket** passou de 15 px para 17 px para dar mais ênfase.


- **Modelos Ollama instalados pela Biblioteca global aparecem no seletor.** O app empacotado injeta `OPENCODE_CONFIG` apontando para o `runtime-opencode-config.json` do servidor, e o OpenCode só relê o `opencode.jsonc` global em um reinício completo do processo. A instalação global do provedor local gravava apenas no arquivo global e o reload em andamento não o carregava. Agora o bloco também é espelhado na config runtime global do engine, mesclando os modelos já presentes nos dois arquivos, e a instalação do escopo workspace passou a ler corretamente `provider.<id>` da config efetiva para não perder modelos já instalados.

- **Plugins empacotados em `Resources/opencode-plugins`.** O build do servidor passou a usar `--root src/opencode-plugins`, gravando os bundles autocontidos diretamente na pasta que o Electron empacota. Antes, o `bun build` aninhava os bundles em `src/opencode-plugins/` e o pacote copiava os arquivos do `tsc` sem bundle, com imports de `zod` e módulos relativos que não resolviam no app instalado; por isso as ferramentas `rocket_docs_search`/`rocket_docs_read` não apareciam no agente empacotado.

- **Download em aba já aberta pelo agente.** Uma aba criada pela pessoa ou existente na conversa, mas não aberta por `browser_open`, não era marcada como controlada pelo agente; o `will-download` a ignorava e o diálogo nativo aparecia, enquanto `browser_download` respondia `download_unavailable`. Agora a primeira navegação ou ação do agente na aba a adota, e os downloads seguintes são capturados. Abas da pessoa sem ação do agente mantêm o diálogo. [Execução autônoma](docs/execucao-autonoma.md).

- **`browser_download` em workspace fora do registro do app.** O destino do download passou a ser autorizado também pela raiz do workspace da própria sessão (enviada pelo engine), não apenas pela lista de workspaces do desktop, que pode estar vazia ao abrir uma pasta diretamente. Caminhos NFC e NFD passaram a ser comparados na mesma forma, então um destino com acentos compostos encontra a pasta decomposta do macOS em vez de retornar `unauthorized_path`. Raiz de volume, home e seus ancestrais continuam recusados. [Execução autônoma](docs/execucao-autonoma.md).

- O botão **X** das notificações (toasts) volta a fechar o cartão. O botão agora é nativo, interrompe o gesto de swipe do Sonner e tem um fallback que remove o nó visual caso o Sonner limpe o estado mas deixe o toast montado.

- As mensagens de erro do visualizador JSON/XML foram localizadas em pt-BR e inglês, incluindo os detalhes de sintaxe do JSON e os casos de XML inválido, vazio ou sem raiz.

- O controle **Mostrar ocultos** da Biblioteca foi movido para a direita, ao lado dos botões de visualização em cartões e lista, e passou a ser um botão somente com ícone e tooltip. Os toggles de cartões/lista também passaram a usar o tooltip padrão, acima do botão e com abertura rápida.

- Prompts salvos com variáveis agora reconhecem nomes com espaços e acentos e geram campos conforme o tipo: texto, texto longo, número, seleção e sim/não. As variáveis aceitam `:number`, `:textarea`, `:boolean` e opções no formato `|opção1/opção2`.

- A impressão de uma resposta para PDF deixa de imprimir a interface do aplicativo. O conteúdo é montado em uma camada temporária de impressão, inclui as imagens e mídias do assistente e remove os controles da conversa.

- O bloco Mermaid reconhece variantes da cerca (`mermaidjs`, `mermaid.js`, `mermaid-js` e `mmd`) e fontes Mermaid sem linguagem explícita. O prompt do agente também orienta o uso de diagramas inline com a cerca `mermaid` e impede que um arquivo criado no workspace substitua a resposta ilustrada no chat.
- Credenciais presentes em variáveis de proxy da engine passam a ser ocultadas dos seus diagnósticos. Quando a resolução do proxy do sistema está habilitada e falha, a requisição é bloqueada em vez de desviar automaticamente para uma conexão direta.

<!-- Ao publicar uma versão, mova para ela apenas mudanças presentes e verificadas neste repositório; informe a data ISO 8601 e vincule as Issues e a Release correspondentes. -->
