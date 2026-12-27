---
title: Tarefas agendadas
description: Agende um prompt para uma data ou para repetir, acompanhe as execuções e decida o que fazer com as atrasadas.
order: 5
tags: tarefas, agendamento, repetição, autonomia
---
# Tarefas agendadas

Uma tarefa agendada é um prompt que o Rocket executa sozinho na hora marcada, uma vez ou em dias repetidos. O agendamento fica neste computador e funciona sem conta na nuvem.

O Rocket precisa estar aberto e o computador ligado na hora marcada. Se não estiverem, nada é executado às escondidas: na volta, o Rocket pergunta o que fazer.

## Criar uma tarefa

1. Escreva o prompt na conversa.
2. Na seta ao lado do botão de enviar, escolha **Criar tarefa…**. Também é possível usar **Nova tarefa** na tela **Tarefas**.
3. Em **Tipo de execução**, deixe **Execução única** ou escolha **Execução em lote**, que roda o prompt uma vez para cada arquivo, como explicado em [Tarefas com vários arquivos](doc:trabalhar/tarefas-em-lote).
4. Em **Quando?**, escolha data e hora, todo dia ou dias da semana. **Agora** vale para a execução em lote; para uma execução única na hora, envie a mensagem normalmente.
5. Escolha o modelo principal e, se quiser, um modelo reserva.
6. Confira o resumo, com as próximas execuções, o fuso horário, a origem dos modelos, as pastas e as operações autorizadas, e clique em **Criar tarefa**.

Cada sessão tem no máximo uma tarefa. Se a sessão ainda tiver o nome padrão, ela passa a se chamar **Tarefa: nome da tarefa**. Anexos não vão com a tarefa: deixe os arquivos na pasta do workspace e cite os nomes no prompt.

### Opções

- **Autonomia**: em **Totalmente autônoma**, o que não estiver autorizado é bloqueado e listado no resultado. Em **Semiautônoma**, a execução para e espera a sua resposta. As pastas e operações autorizadas vêm de [Autonomia e permissões](doc:trabalhar/autonomia-e-permissoes), e vale sempre a regra mais restrita. Se você liberar algo depois de criar a tarefa, use **Atualizar permissões**, no topo da sessão da tarefa.
- **Incluir o último resultado no próximo prompt**: útil para comparar com a execução anterior.
- **Notificações do sistema**: ao terminar e em falhas, ou só em falhas. Elas só aparecem se as notificações estiverem ligadas nas Configurações.
- **Executar atrasada sem perguntar**: vem desmarcada.
- **O que o modelo pode usar**: os [pacotes de permissão](doc:trabalhar/autonomia-e-permissoes) desta tarefa. Começam iguais aos do workspace, menos **Executar scripts**, e a escolha não muda o workspace. Duas tarefas com **Usar o navegador** nunca rodam ao mesmo tempo. Se algo for bloqueado, o cartão da execução oferece **Permitir e repetir**.

## Acompanhar

No topo da sessão, uma faixa mostra a próxima execução e os botões para executar agora, pausar, editar e excluir. Abaixo da conversa há um cartão por execução, com situação, duração, modelo usado, resumo e arquivos gerados. **Abrir conversa** mostra tudo o que aconteceu naquela execução.

Na barra lateral, um relógio identifica a sessão:

| Relógio | Situação |
| --- | --- |
| Azul | Agendada |
| Animação de pontos | Em execução |
| Verde | Resultado novo |
| Laranja | Precisa da sua resposta |
| Vermelho | A última execução falhou |
| Cinza | Pausada |

A tela **Tarefas** reúne as tarefas de todos os workspaces. Nela também se ajusta quantas execuções cada provedor atende ao mesmo tempo: o padrão é 1 para modelos neste computador e 4 para modelos em rede.

O histórico de execuções é mantido por 30 dias.

## Tarefas atrasadas

Se o horário passou com o Rocket fechado ou o computador suspenso, ou se uma execução foi interrompida, um aviso reúne as tarefas pendentes. Para cada uma, escolha:

- **Executar agora**;
- **Adiar**, por uma hora, para hoje à noite ou para outro horário;
- **Pular**.

Uma tarefa que perdeu vários horários gera uma só pergunta. Ao sair do Rocket com tarefas ativas, ele lista as que não serão executadas.

## Modelo reserva

O modelo reserva só é usado quando o principal continua indisponível depois de três tentativas, em cerca de cinco minutos. O cartão mostra quando e por que ele entrou.

## Nuvem externa

Usar um modelo em nuvem externa exige uma confirmação ao criar a tarefa, porque o prompt e os arquivos lidos são enviados em todas as execuções. Um reserva externo pede confirmação própria. Se a política de provedores bloquear a nuvem externa, nada é enviado: a tarefa usa um reserva permitido ou pede a sua atenção.

## Arquivar ou excluir a sessão

Arquivar a sessão pausa a tarefa. Excluir a sessão exclui também o agendamento. O Rocket avisa antes nos dois casos.
