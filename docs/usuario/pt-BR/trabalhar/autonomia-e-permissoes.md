---
title: Autonomia e permissões
description: Entenda a diferença entre permissões do agente e o modo de autonomia da sessão.
order: 3
tags: autonomia, permissões, segurança, pastas autorizadas
---
# Autonomia e permissões

O Rocket separa duas coisas:

- **Permissões** — o que o agente pode fazer neste computador e neste workspace. Quem decide é o motor de execução e as configurações de pastas e ferramentas.
- **Autonomia** — como o agente trata os pedidos de permissão durante uma tarefa.

A autonomia **nunca amplia** uma permissão que o motor bloqueou. Ela só evita interrupções para aquilo que já foi autorizado.

## Modos de autonomia

O seletor fica na caixa de mensagem, ao lado do modelo:

| Modo | Comportamento |
|---|---|
| **Supervisionado** | Cada pedido de permissão é exibido para você responder. |
| **Semiautônomo** | O que já está autorizado roda sem perguntar; o restante continua aguardando você. |
| **Totalmente autônomo** | Executa a tarefa do início ao fim; operações não autorizadas são bloqueadas e registradas, sem interromper para perguntar. |

Novos workspaces começam em **Supervisionado** por padrão. Aumente a autonomia em **Configurações → Permissões** quando estiver confiante no fluxo. Para o passo a passo da sessão atual e do padrão do workspace, veja [como mudar o modo padrão de execução](doc:trabalhar/modo-de-execucao).

## Perguntas do agente

Quando precisa de uma decisão sua, o agente mostra uma pergunta acima da caixa de mensagem. Escolha uma opção ou digite outra resposta.

Se não quiser responder, clique em **Dispensar**. A pergunta é encerrada sem resposta, inclusive quando há mais de uma no mesmo cartão, e o agente para. Escreva uma nova mensagem para dizer como continuar.

## Revisão de tarefas longas

Ao final de tarefas longas, o Rocket pode apresentar um resumo do que foi feito e pedir sua aprovação antes de concluir. Use **Aprovar** para aceitar o resultado ou **Pedir ajustes** para descrever o que deve mudar.

<figure class="doc-figure">
  <img src="../../imagens/app/windows-sessao-aprovacao.webp" alt="Sessão do Rocket no Windows exibindo o resultado de uma tarefa de edição de vídeo e as opções Aprovar e Pedir ajustes" loading="lazy" decoding="async" width="1180" height="827">
  <figcaption>Em tarefas longas, você pode aprovar o resultado ou pedir ajustes antes de concluir.</figcaption>
</figure>

## Pastas autorizadas

O agente só acessa o workspace atual e pastas incluídas explicitamente. Para adicionar uma pasta:

1. Abra **Configurações → Geral** ou o painel de pastas autorizadas do workspace.
2. Adicione a pasta que precisa ser lida ou editada.
3. Volte à conversa e peça novamente a operação.

Evite autorizar pastas amplas como a pasta pessoal inteira ou a raiz do sistema. Prefira a pasta do projeto.

## Pacotes de permissão

Em **Configurações → Permissões → Execução autônoma**, os pacotes dizem o que o modelo pode fazer sozinho. Eles são o ponto de partida das tarefas agendadas e em lote, que conferem todos os comandos. Nas conversas em modo **Semiautônomo** ou **Totalmente autônomo**, respondem aos pedidos de permissão do motor: o que ele já libera sem pedir, como comandos dentro do workspace na configuração padrão, não passa pelos pacotes. São seis. Em um workspace novo, vêm ligados **Consultar arquivos**, **Pesquisar na web** e **Usar o navegador**; os demais, desligados. Tarefas em lote sempre começam sem a web e sem o navegador:

| Pacote | O que libera |
|---|---|
| **Consultar arquivos** | Listar, ler, pesquisar e ver o tamanho dos arquivos. |
| **Organizar arquivos** | Criar pastas, copiar, mover e renomear, sem apagar nem substituir nada. |
| **Converter documentos e dados** | PDF, Word, planilhas, XML, JSON e SQLite, com os programas instalados no computador. A tela mostra quais foram encontrados. |
| **Pesquisar na web** | Pesquisar e ler páginas. O conteúdo dos arquivos pode ser enviado a sites. |
| **Usar o navegador** | Abrir páginas, clicar, preencher e baixar. O conteúdo dos arquivos pode ser enviado a sites. |
| **Executar scripts** | Python, Node e PowerShell. |

Os três primeiros só funcionam nas pastas autorizadas. O Rocket confere o comando inteiro, inclusive os combinados, e recusa o que não consegue conferir com segurança. Apagar arquivos e usar privilégios de administrador ficam fora de todos os pacotes.

> **Atenção:** um script pode fazer qualquer coisa no computador, inclusive alterar ou apagar arquivos originais e usar a internet. Com **Executar scripts** ligado, o Rocket não garante a proteção dos originais.

Quando algo é negado em uma conversa autônoma, ela explica o que o modelo quis fazer e qual pacote libera. **Abrir Permissões** leva à tela certa. Depois de ligar o pacote, peça de novo.

A lista livre de comandos fica em **Avançado** e vale junto com os pacotes. Ela compara só o texto do comando, sem conferir as pastas. Quem já tinha comandos liberados continua com a mesma lista, e nenhum pacote é ligado sozinho.

## Boas práticas

- Revise os pedidos de permissão antes de aprovar.
- Use o modo semiautônomo para tarefas repetitivas já conhecidas.
- Verifique os arquivos produzidos antes de enviar ou publicar.
- Em sistemas institucionais, mantenha as [guardas do navegador](doc:trabalhar/arquivos-e-navegador) revisadas.

Veja também [execução autônoma e batch](doc:problemas/comuns) e [RAG do workspace](doc:recursos/rag-do-workspace).
