# Avaliação do sandbox local

Avaliação em 2026-11-22 dos recursos do OpenWork [#7517](https://github.com/different-ai/openwork/pull/7517), [#7527](https://github.com/different-ai/openwork/pull/7527) e [#7554](https://github.com/different-ai/openwork/pull/7554). O sandbox local **ainda não está integrado ou ativo no Rocket**.

## O que o OpenWork oferece

O OpenWork usa uma microVM local com o `microsandbox` para ferramentas de shell e arquivos. No modo opcional, as ferramentas da microVM são adicionadas às ferramentas normais; isso não impede que o agente escolha as ferramentas do computador. No modo obrigatório, seis ferramentas nativas são substituídas pelas equivalentes da microVM, e outros caminhos, como MCP e navegador embutido, são bloqueados. Falhas da microVM não podem executar a mesma operação no host como alternativa.

O isolamento é das ferramentas do agente, não da engine confiável inteira. Pastas montadas com escrita permanecem acessíveis e alteráveis no host. A configuração inicial do upstream desativa a rede do guest; a distribuição empacotada mais recente prepara uma imagem fixada e precisa incluir e assinar os componentes nativos. Segundo a documentação upstream, os alvos locais são macOS Apple Silicon e Linux com KVM; Windows não integra essa primeira implementação.

## Adequação ao Rocket

O isolamento faz sentido para execução local em ambiente corporativo, especialmente para limitar acesso do agente a arquivos e rede. O modo obrigatório é o que pode atender a uma exigência de não executar ferramentas diretamente no host. O modo opcional é útil para experimentação, mas não deve ser apresentado como proteção geral.

Uma cópia direta não fornece essa garantia aqui. O Rocket usa OpenCode v1.18.18 por padrão e uma v2 experimental diferente da v2.2.6 usada pela implementação upstream; o mecanismo de substituição do catálogo e os bloqueios de execução dependem daquela engine e de seus pontos de extensão. O código do adaptador de microVM, das ferramentas e do plugin v2 foi incorporado para preparação e testes, mas não está integrado ao fluxo de execução nem empacotado; faltam também a política institucional e os bloqueios completos das superfícies alternativas. A integração anterior do navegador ocorre no host e também precisaria ser bloqueada ou revista quando o modo obrigatório estiver ativo.

O computador usado nesta análise informou `Darwin arm64` e `kern.hv_support=1`. Na integração preparatória posterior, testes com perfil e VM temporários confirmaram em uma microVM real a montagem somente leitura, a execução das ferramentas do Rocket no guest Linux, a escrita em uma pasta montada, a ausência de acesso a um arquivo de teste fora das montagens e o bloqueio de saída de rede na configuração testada. Isso não comprova isolamento da engine, bloqueio de caminhos alternativos ou funcionamento do aplicativo empacotado.

As variáveis `OPENWORK_SANDBOX_ENABLED` e `OPENWORK_SANDBOX_BACKEND` do servidor são apenas declarações de capacidade de uma implantação externa. Elas não criam nem verificam isolamento das ferramentas locais. O sandbox de iframe de MCP Apps é outro mecanismo e não isola a engine.

## Preparação incorporada

O módulo [`sandbox-mounts.ts`](../apps/server/src/sandbox-mounts.ts) adapta isoladamente o planejamento de pastas do upstream, com testes para regras concretas de autorização, subárvores negadas, aliases por links simbólicos e proteção de diretórios internos. Ele **não está ligado à engine, não monta pastas e não oferece isolamento**. Antes de usá-lo, a integração deverá fornecer uma lista completa e confiável de caminhos protegidos e revalidar os riscos de corrida e aliases de arquivos.

Os pacotes `@openwork/sandbox` e `@openwork/sandbox-microsandbox`, o executor de ferramentas e o plugin v2 também estão presentes como componentes experimentais. Nenhuma configuração da interface ou API permite ativar o modo obrigatório no Rocket.

Em uma prova isolada posterior, uma engine OpenCode v2.2.6 real, um modelo simulado em loopback, a ponte autenticada e uma microVM real executaram chamadas de shell e escrita no guest, com apenas as seis ferramentas oferecidas. Uma tentativa posterior com o runtime indisponível não alterou um arquivo do host. Uma segunda prova comparou um plugin hostil no projeto: ele foi carregado no modo comum e não foi carregado com descoberta de projeto desativada e catálogo restrito. O binário usado foi baixado separadamente e teve o SHA-512 conferido; a engine normal do Rocket não foi alterada. Esses ensaios não exercitam o aplicativo Rocket ou suas demais rotas.

Também foram preparados um instalador isolado para a engine fixada, uma verificação de versão, origem do plugin e isolamento de configuração, um classificador de rotas e uma ponte autenticada. **Nenhum desses componentes está conectado ao fluxo de produção do Rocket**; testes unitários dos classificadores não demonstram que todos os caminhos do aplicativo estejam bloqueados.

Um controlador experimental agora compõe a ponte com a criação e destruição de uma microVM por workspace. Ele verifica se a instância ainda está ativa e espera as operações em andamento no encerramento. Um teste com microVM real confirmou a escrita em uma montagem, a inacessibilidade de um arquivo externo e o fechamento da ponte. O chamador ainda deve fornecer um provedor local com montagens validadas e rede desativada; o controlador não constitui uma política de segurança e não está ligado ao aplicativo.

Uma inicialização experimental adicional combina esse controlador com uma engine v2.2.6, configuração privada, descoberta de projeto desativada e verificação do plugin ativo antes de retornar a conexão. A prova com modelo simulado, engine e microVM reais verificou o catálogo restrito e operações no guest. O banco de sessões agora persiste em diretório externo ao workspace e foi recuperado após reiniciar a engine. Uma trava impede duas engines de usar o mesmo banco; após uma queda, ela permanece até recuperação explícita, que ainda não foi implementada. A configuração e as credenciais transitórias são removidas no encerramento normal. A inicialização constrói a microVM local com rede desativada e verifica cada montagem contra o diretório persistente, os arquivos privados, o plugin e o binário; uma prova real confirmou que o banco não estava visível ao guest. A interface experimental restringe as chamadas à engine e não entrega suas credenciais ao chamador. Ela não integra o servidor ou o aplicativo e não bloqueia suas outras superfícies. A integridade do binário e do plugin, a lista de outros diretórios protegidos e a política de montagem continuam sendo responsabilidades do chamador; também restam riscos de alterações de caminhos entre a validação e a montagem.

As provas experimentais são reproduzíveis com um binário OpenCode v2.2.6 cuja integridade já tenha sido verificada. O primeiro comando compara o carregamento de plugin de projeto nos dois modos; o segundo cria e destrói uma microVM real em um `MSB_HOME` temporário informado pelo operador:

```sh
ROCKET_SANDBOX_TEST_ENGINE=/caminho/para/opencode pnpm --filter openwork-server test:sandbox-v2-native
MICROSANDBOX_LIVE=1 MSB_HOME=/caminho/temporario ROCKET_SANDBOX_TEST_ENGINE=/caminho/para/opencode pnpm --filter @openwork/sandbox-microsandbox test:rocket-engine-live
MICROSANDBOX_LIVE=1 MSB_HOME=/caminho/temporario pnpm --filter @openwork/sandbox-microsandbox test:rocket-runtime-live
MICROSANDBOX_LIVE=1 MSB_HOME=/caminho/temporario ROCKET_SANDBOX_TEST_ENGINE=/caminho/para/opencode pnpm --filter @openwork/sandbox-microsandbox test:rocket-composed-live
```

Os scripts verificam a versão anunciada, mas não conferem a integridade do binário informado por variável. A instalação preparada pelo Rocket confere o hash do arquivo baixado. A prova com microVM usa um modelo simulado local, baixa a imagem quando necessário e não valida a integração com o Pleiades.

## Condições para uma integração utilizável

Na versão local instalada do SDK `microsandbox`, `MountBuilder.bind(host: string)` recebe um caminho; as declarações disponíveis não expõem uma montagem a partir de descritor já aberto. Portanto, a revalidação antes da criação da VM não garante que o mesmo diretório será montado se um caminho for alterado concorrentemente. Eliminar essa janela exige uma garantia verificável no backend nativo ou outro desenho de armazenamento, além dos bloqueios das interfaces do servidor e do Electron.

A [documentação de segurança do microsandbox](https://github.com/superradcompany/microsandbox/blob/main/docs/security/filesystem.mdx) descreve proteção das consultas *dentro* da raiz compartilhada, inclusive `openat2` em Linux. Essa garantia não comprova que a seleção inicial da raiz seja atômica. Em Linux, uma alternativa a investigar no backend é abrir a raiz com resolução restrita por `openat2` e manter a identidade do diretório até a criação do compartilhamento; seria necessário demonstrar que o backend realmente consome esse mesmo descritor. Essa API não resolve o caso macOS. Outra opção é compartilhar apenas armazenamento privado controlado pelo Rocket e fazer importação/exportação explícita, com cópia segura por descritores, controle de links, conflitos e autorização de escrita. Uma simples cópia recursiva por caminhos pode reproduzir a corrida e não é solução comprovada. Ambas as alternativas exigem protótipo e testes adversariais por plataforma antes de ativar o modo obrigatório.

Uma prova adicional iniciou uma microVM real sem nenhuma montagem de host, executou comandos e escreveu no sistema de arquivos do guest; um arquivo de teste no host não estava visível. Isso confirma a viabilidade básica de trabalhar sem montagem direta, mas não implementa transferência segura de dados, persistência, nem integração ao aplicativo. O ensaio está em `packages/sandbox-microsandbox/src/private-storage.live.test.ts` e requer `MICROSANDBOX_LIVE=1` e um `MSB_HOME` temporário.

1. Definir uma engine suportada e verificá-la com o Rocket e o Pleiades; não anunciar modo obrigatório na v1 atual sem um mecanismo de interceptação e bloqueio comprovado.
2. Integrar o runtime local, a imagem fixada e o empacotamento nativo por plataforma, com licença e assinatura verificadas e sem dependência obrigatória de nuvem.
3. Substituir ferramentas e bloquear caminhos alternativos de execução e acesso a arquivos, incluindo shell, PTY, extensões de projeto, MCP, navegador, uploads e APIs diretas. Decidir explicitamente quais recursos estarão indisponíveis no modo obrigatório.
4. Definir política local e institucional confiável, mudanças de modo apenas em fronteiras seguras e comportamento restritivo quando o sandbox ou a política estiverem indisponíveis. Não restaurar ferramentas do host silenciosamente.
5. Validar montagens e revogação, rede, persistência, encerramento e limpeza com processos reais; demonstrar isolamento contra arquivos não montados e falhas deliberadas. Testar o aplicativo empacotado, não apenas módulos ou mocks, no macOS e Linux suportados; definir uma alternativa ou declarar indisponibilidade no Windows.

O planejamento de pastas é uma preparação para esse trabalho, não um aceite de segurança. Até a integração e seus testes completos, o Rocket deve ser tratado como executando suas ferramentas locais no host.
