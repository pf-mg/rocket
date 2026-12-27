---
title: Tarefas com vários arquivos
description: Aplique o mesmo prompt a cada arquivo de uma pasta, acompanhe o progresso e repita só o que falhou.
order: 6
tags: lote, arquivos, pasta, planilha, processados
---
# Tarefas com vários arquivos

Uma tarefa pode aplicar o mesmo prompt a cada arquivo de uma lista ou de uma pasta, até 10.000 por vez. Cada arquivo tem a sua própria conversa e o seu próprio resultado, e o conjunto ocupa uma só linha na barra lateral.

O Rocket precisa ficar aberto até o fim. Se ele fechar, o que já terminou fica salvo.

## Criar

1. Abra **Criar tarefa…**, na seta ao lado do botão de enviar, ou **Nova tarefa**, na tela **Tarefas**.
2. Em **Tipo de execução**, escolha **Execução em lote**: o prompt roda uma vez para cada arquivo escolhido.
3. Escolha uma pasta ou arquivos avulsos. Na pasta, é possível filtrar por tipo e incluir subpastas. O Rocket mostra quantos arquivos encontrou.
4. Em **Quando?**, escolha **Agora** ou um horário, que pode se repetir.
5. Confira o resumo e clique em **Testar com 3 arquivos**.

Se a pasta estiver fora do workspace, o Rocket pede para autorizá-la. Ela entra na lista de pastas autorizadas do workspace e vale também para as conversas. Arquivos ocultos, atalhos que apontam para fora da pasta e pastas chamadas **Resultados** ou **Processados**, em qualquer nível, são ignorados. Por isso, a própria pasta do workspace pode ser a entrada.

### O prompt

O prompt é o mesmo para todos, e o Rocket entrega um arquivo por vez ao modelo. Para citar o nome do arquivo no texto, escreva `{{arquivo}}`. Em um prompt da Biblioteca que use essa variável, deixe o campo em branco para que o Rocket o preencha.

### Testar antes

O teste processa três arquivos, mostra os resultados e estima o tempo do lote inteiro. Ele não move os originais. A tarefa fica salva e nada mais é executado até você clicar em **Processar** ou, se houver horário marcado, em **Ativar agendamento**.

## Resultados

Os resultados ficam em **Resultados**, dentro da pasta de entrada, com uma pasta por execução e, dentro dela, uma por arquivo. Você escolhe guardar a resposta em texto, os arquivos que o modelo gerar ou ambos. No fim, a planilha `resultado.csv` reúne arquivo, situação, modelo e resposta, e abre direto no Excel.

Cada arquivo é tratado em separado, e vários podem rodar ao mesmo tempo. Por isso, um arquivo comum a todos, como um banco de dados ou uma planilha única, não é montado durante o lote. Peça um resultado por arquivo, por exemplo um JSON, e depois junte tudo em uma conversa comum.

## Arquivos originais

Os originais são somente leitura para o modelo. Para que ele possa alterá-los, marque **Permitir que o modelo altere os arquivos originais**.

Com **Mover para Processados ao concluir**, o Rocket move cada original depois de gravar o resultado dele. A opção vem marcada em tarefas que se repetem e desmarcada nas de uma vez só. As subpastas são mantidas, nenhum arquivo é sobrescrito e os que falharam ou foram bloqueados ficam onde estavam. **Devolver à pasta de entrada**, no cartão da execução, desfaz os movimentos.

## Acompanhar

O cartão na sessão da tarefa mostra a barra de progresso e uma tabela com a situação de cada arquivo e o modelo usado. Clique em uma linha para abrir a conversa daquele arquivo.

- **Pausar lote** e **Continuar**: os concluídos não são repetidos.
- **Cancelar lote**: guarda o que já terminou.
- **Repetir só os que falharam**: inclui os bloqueados e não toca nos demais.

Se o Rocket fechar no meio, o lote volta pausado e aparece no aviso de tarefas atrasadas. Ele só continua quando você mandar.

## Falhas e modelo indisponível

Cada arquivo tem até duas tentativas, e a falha de um não para os outros. Se o provedor parar de responder em cinco arquivos seguidos, o modelo reserva assume os restantes. Sem reserva, o lote pausa e avisa você. O lote também pausa, com a explicação no cartão, quando cinco arquivos seguidos falham ou são bloqueados pelo mesmo motivo.

Um arquivo aparece como **Bloqueado** quando o modelo precisou de algo que não estava autorizado e não entregou o resultado. A tabela mostra o que foi negado e como resolver. Se o modelo entregou o resultado mesmo assim, o arquivo fica **Concluído**, com um detalhe como **1 ação negada**. Clique nele para ver o que foi.

**Com aviso** aparece quando o resultado pode estar incompleto: resposta cortada pelo limite de tamanho, arquivos gerados sem a resposta ou resposta sem nenhum arquivo gerado.

Em **Totalmente autônoma**, ninguém responde às perguntas do modelo durante o lote. O Rocket pede que ele decida com o que tem e termine.

## O que o modelo pode usar

Ao criar a tarefa, escolha os [pacotes de permissão](doc:trabalhar/autonomia-e-permissoes) dela. A escolha vale só para esta tarefa e não muda o workspace. Um lote novo começa com os pacotes do workspace, mas sem **Pesquisar na web**, **Usar o navegador** e **Executar scripts**, que precisam ser marcados em cada lote.

- **Pesquisar na web** e **Usar o navegador**: o conteúdo dos arquivos pode ser enviado a sites e serviços externos. Com o navegador, o lote processa um arquivo por vez.
- **Executar scripts**: um script pode alterar os originais e usar a internet, e o Rocket não garante a proteção deles.
- **Permitir conectores (MCP)**: opção separada, desligada nos lotes.

### Quando algo é bloqueado

O cartão diz o que o modelo quis fazer e qual pacote falta, já no teste com três arquivos:

- **Permitir e repetir** liga o pacote nesta tarefa. No teste, os três arquivos são refeitos. No lote, voltam os bloqueados, os que falharam e os que ficaram com aviso por causa do bloqueio. Os concluídos e os que já foram movidos para **Processados** não são refeitos.
- **Manter bloqueado** encerra o aviso.

Para mudar os pacotes com o lote pausado, edite a tarefa e clique em **Salvar alterações**. A mudança vale para os arquivos que faltam quando você continuar.

Lotes criados antes dos pacotes continuam com o acesso que tinham. Se for o caso, a sessão da tarefa avisa que o navegador e a internet estão ligados, e **Desligar** os retira.

### Se as permissões do workspace mudarem

A tarefa guarda as permissões que você aprovou ao criá-la. Se elas mudarem depois em Configurações, a sessão da tarefa mostra **Atualizar permissões**, com o que passa a valer. Nada é ampliado antes de você confirmar. O que for retirado em Configurações deixa de valer na execução seguinte ou ao continuar o lote. Editar e salvar a tarefa também atualiza as permissões, e o resumo mostra a diferença.

## Tarefas que se repetem

A cada execução, a pasta é lida de novo e só entram os arquivos novos ou alterados. Desmarque **Processar só arquivos novos ou alterados** para processar todos sempre.

## Nuvem externa

Com um modelo em nuvem externa, o resumo informa quantos arquivos serão enviados e a qual modelo, e pede a sua confirmação. Mudar os arquivos ou a pasta pede uma nova confirmação.
