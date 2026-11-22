# Revisão das restrições de diretórios

Revisão em 2026-11-22 da correção do OpenWork [#6822](https://github.com/different-ai/openwork/pull/6822), commit [416fe193](https://github.com/different-ai/openwork/commit/416fe193a807c324684127218efd7380de21d411).

## O que a correção upstream faz

O OpenWork mais recente recebe do Den regras corporativas de acesso a diretórios externos. Quando a regra da organização exige aprovação ou bloqueia o acesso, o servidor recusa operações de execução do OpenCode v1, que não garante a aplicação dessas regras corporativas. Leituras de histórico e interrupção continuam permitidas. A política deve ser verificada para a identidade conectada; dados persistidos de outra sessão não autorizam a execução.

## Situação do Rocket

- O Rocket usa o OpenCode v1 como engine padrão (`constants.json` fixa v1.18.18); a v2 é experimental e vem desativada por padrão. Portanto, não seria seguro orientar o usuário a trocar de engine como se a v2 já tivesse sido validada para o Rocket.
- Este código não contém o serviço upstream de políticas corporativas de agentes nem a verificação dessas políticas por identidade. Assim, não há uma regra institucional equivalente para o bloqueio upstream consultar. A configuração existente de pastas autorizadas é uma lista local editável, e não uma política corporativa autenticada.
- A lista editada na interface é gravada na configuração global da engine compartilhada. As regras efetivas também podem depender da configuração do workspace e do agente. A tela de permissões efetivas consulta a engine para o agente escolhido; não é uma auditoria de todos os agentes nem uma garantia de isolamento.
- O controle `external_directory` é uma configuração de permissões da engine. Não é isolamento de processos do sistema operacional; comandos, extensões e outros caminhos de acesso precisam ser considerados separadamente. Esta revisão não verificou exaustivamente a execução real de todas as ferramentas, agentes, comandos ou variações de configuração.

Por essas diferenças, a recusa genérica de execução do patch upstream não foi portada. Bloquear a engine padrão com base na lista local, que é de concessões e não de política institucional, alteraria seu significado e poderia impedir tarefas normais sem garantir isolamento.

## Para uma política institucional futura

Antes de aplicar uma proteção equivalente, definir uma fonte institucional local ou corporativa autenticada, suas regras de precedência, vínculo à identidade e comportamento quando indisponível. A aplicação deve ocorrer nos pontos reais de execução, considerando comandos, terminais, agentes personalizados, acesso direto à engine e demais superfícies, além de preservação de leitura e interrupção. Validar com as versões efetivamente distribuídas da engine e, caso se pretenda isolamento de arquivos, avaliar controles do sistema operacional ou sandbox. Nenhuma dessas garantias está implementada por esta revisão.
