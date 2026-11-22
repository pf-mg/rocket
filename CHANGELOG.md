---
up:
  - "[[rocket]]"
---
# Changelog

Registro das mudanças **deste repositório**. Nenhuma versão do Rocket foi publicada a partir daqui. O [histórico](docs/historico/README.md) descreve o harness no backup; as implementações do servidor e dos nodes pertencem ao futuro projeto `pleiades`.

## Não lançado

### Adicionado

- Continuação experimental do sandbox obrigatório: adicionados instalador separado para OpenCode v2.2.6 com integridade fixada, verificação de admissão da engine, classificadores de rotas/arquivos e ponte local autenticada. Em teste isolado com engine v2.2.6 real, modelo local simulado e microVM real, o catálogo ficou restrito a seis ferramentas, shell e escrita foram enviados ao guest e uma falha do sandbox não causou execução no host. O **aplicativo ainda não ativa o modo obrigatório**: a seleção segura da engine, aplicação dos bloqueios a todas as superfícies, ciclo de vida e validação do aplicativo empacotado continuam pendentes. Ver [sandbox local](docs/sandbox-local.md).
- Preparação adicional do modo obrigatório: incorporados o contrato e o adaptador local de microVM do OpenWork, as ferramentas de guest e o plugin v2, ainda **sem conexão à engine ou opção de ativação**. Testes simulados cobrem o catálogo restrito; em macOS Apple Silicon, testes com microVM real verificaram montagem somente leitura, execução Linux, escrita autorizada, inacessibilidade de um arquivo do host não montado e bloqueio de saída de rede na configuração testada. O modo obrigatório permanece indisponível até validar engine compatível, bloqueios das demais superfícies e empacotamento; detalhes em [sandbox local](docs/sandbox-local.md).
- Avaliação do sandbox local do OpenWork ([#7517](https://github.com/different-ai/openwork/pull/7517), [#7527](https://github.com/different-ai/openwork/pull/7527), [#7554](https://github.com/different-ai/openwork/pull/7554)) e módulo preparatório isolado para planejamento de pastas, com testes de permissões, caminhos canônicos e diretórios protegidos. O módulo não está ligado à engine e **não ativa sandbox**; os requisitos e limites estão em [sandbox local](docs/sandbox-local.md).
- Suporte opcional ao proxy do sistema para a engine OpenCode v1 gerenciada, adaptado do OpenWork [#7558](https://github.com/different-ai/openwork/pull/7558), incluindo consulta por destino, encaminhador local autenticado e respeito a proxies já configurados. A ativação, os limites e o comportamento em falhas estão em [Proxy do sistema](docs/proxy-do-sistema.md); o recurso permanece desligado por padrão até validação institucional.
- Registro de análise do upstream para futuras incorporações seletivas: o ancestral comum do fork é o commit [89558a9877a46f02373d8d5a7be44b0d95335e0c](https://github.com/different-ai/openwork/commit/89558a9877a46f02373d8d5a7be44b0d95335e0c), de 2026-09-05 (4.855 commits alcançáveis). A investigação comparou-o à branch `dev` no commit [bd492bce81465995e0532bf46be1ea708d5b444e](https://github.com/different-ai/openwork/commit/bd492bce81465995e0532bf46be1ea708d5b444e), de 2026-11-20. O histórico comum está no `PleiadesRocket-backup`; o Rocket atual começou com uma importação em 2026-09-24. A diretriz é selecionar melhorias compatíveis com o perfil local-first e corporativo, sem incorporar a plataforma de nuvem por padrão.
- Documentação inicial do harness Rocket adaptada ao estado da migração: painel do projeto, roadmap, decisões e este changelog.
- [Especificação histórica do adapter Rocket](docs/historico/rocket-etapa3.md) e [índice dos deltas relevantes](docs/historico/README.md).
- Código fonte versionado do harness Rocket, incluindo `apps/app/`, `apps/desktop/`, o sidecar OpenWork em `apps/server/`, pacotes compartilhados e scripts de build, a partir do commit `0818b59623d55a110931219603fd3596eff6763e` de `PleiadesRocket-backup`.
- Licenças, manifesto do workspace e lockfile necessários para instalar e compilar o fork.

### Alterado

- Repositório migrado para o GitHub privado em [agnoldo/rocket](https://github.com/agnoldo/rocket), após a indisponibilidade do GitLab. A branch `main` foi enviada ao novo `origin`; o endereço anterior foi preservado localmente como remote `gitlab`.
- Revisada a correção upstream de políticas corporativas para agentes legados [#6822](https://github.com/different-ai/openwork/pull/6822): o Rocket usa v1 por padrão, mas ainda não possui a fonte de política institucional do Den; a recusa de execução não foi portada. A [análise](docs/revisao-restricoes-diretorios.md) registra a distinção e as condições para uma implementação futura. A descrição de pastas autorizadas em português e inglês agora informa que a configuração é compartilhada pela engine e não constitui isolamento de processos.
- Boilerplate substituído por informações do Rocket e pela fronteira de integração com o projeto externo `pleiades`.
- Workspace e comandos de raiz ajustados para os pacotes importados, sem depender de `ee/` nem do avaliador que permaneceu no backup.
- Lockfile recalculado para o novo conjunto de pacotes.

### Corrigido

- Adaptação de correções de estabilidade do OpenWork: a inicialização deixa de ler a configuração do workspace quando não precisa dela ([#7129](https://github.com/different-ai/openwork/pull/7129)); uma aba do navegador cujo processo caiu não recebe comandos de emulação até ser recarregada ([#6963](https://github.com/different-ai/openwork/pull/6963)); e a interrupção de navegações nativas e o fechamento de abas canceladas são adiados até o retorno do callback do Electron ([#7123](https://github.com/different-ai/openwork/pull/7123)).
- A substituição da engine preserva sessões conhecidas quando uma consulta de atividade falha ou retorna dados inválidos, em vez de interpretar a falha como engine ociosa; o prazo de inatividade continua limitando a espera ([#5156](https://github.com/different-ai/openwork/pull/5156)).
- Revisada a recuperação da cópia de histórico v2 ([#6583](https://github.com/different-ai/openwork/pull/6583)): ela não foi portada porque o Rocket ainda não tem o mecanismo upstream de migração/cópia de histórico ao qual a correção se aplica; a v2 permanece experimental.
- Identificada como trabalho futuro a recuperação automática de falhas da engine v2 ([#6596](https://github.com/different-ai/openwork/pull/6596)). O Rocket possui uma v2 experimental, mas a implementação upstream depende de uma gestão de ciclo de vida e migração que divergiu; não se deve presumir recuperação automática na versão atual.
- Credenciais presentes em variáveis de proxy da engine passam a ser ocultadas dos seus diagnósticos. Quando a resolução do proxy do sistema está habilitada e falha, a requisição é bloqueada em vez de desviar automaticamente para uma conexão direta.
- A porta CDP de depuração deixa de abrir automaticamente no aplicativo empacotado, conforme a correção upstream [#6876](https://github.com/different-ai/openwork/pull/6876). Para diagnóstico autorizado, é possível iniciar com `OPENWORK_ELECTRON_REMOTE_DEBUG_PORT=9223` (ou outro número de porta válido), sabendo que outros programas locais podem inspecionar e controlar o aplicativo. Em desenvolvimento, a seleção automática permanece.
- A automação do navegador volta a funcionar com a porta CDP fechada, usando o controlador de tarefas do OpenWork no processo Electron e uma ponte local autenticada por token. Cada conversa acessa apenas suas próprias abas; observações, interações e visualizações HTTP/HTTPS locais passam pelo controlador nativo. Senhas e pagamentos ficam a cargo do usuário; upload de arquivos e WebMCP ainda não foram integrados. A mudança adapta o mecanismo presente no OpenWork em [786f5be](https://github.com/different-ai/openwork/commit/786f5be0925b7c0f7ff7fb27960a65405b4194fc), sem trazer seus serviços de nuvem.

<!-- Ao publicar uma versão, mova para ela apenas mudanças presentes e verificadas neste repositório; informe a data ISO 8601 e vincule as Issues e a Release correspondentes. -->
