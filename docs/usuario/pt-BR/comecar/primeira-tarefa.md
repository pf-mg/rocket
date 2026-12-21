---
title: Sua primeira tarefa
description: Escolha um workspace e um modelo, envie um pedido e acompanhe o resultado.
order: 2
tags: primeira tarefa, começar, workspace, modelo
---
# Sua primeira tarefa

Em poucos passos você já consegue pedir algo ao Rocket.

## 1. Escolha ou crie um workspace

Um **workspace** é uma pasta do seu computador. O agente pode ler e escrever apenas nos locais autorizados. Na primeira abertura, o Rocket explica o que é um workspace e permite escolher uma pasta para começar; se quiser conhecer antes, use **Ver tutoriais**. Na barra lateral, escolha um workspace existente ou clique em **+** para adicionar uma pasta.

Para editar documentos que estão em outra pasta, veja [pastas autorizadas e permissões](doc:trabalhar/autonomia-e-permissoes).

## 2. Escolha um modelo

Use o seletor de modelo na caixa de mensagem. Se a lista estiver vazia ou o modelo aparecer indisponível:

- para a rede institucional, [configure o Pleiades](doc:configurar/pleiades);
- para uso offline, [configure um provedor local](doc:configurar/provedores-locais).

Na primeira vez que você envia um prompt com um modelo em nuvem externa, o Rocket mostra um aviso explicando que o texto, os anexos e o contexto do workspace saem deste computador. O diálogo também lembra onde trocar o modelo, onde configurar outros provedores em **Configurações → Provedores de IA** e como abrir o tutorial do Ollama na Biblioteca. Modelos locais e do Pleiades não mostram esse aviso.

## 3. Escolha o modo de autonomia

Ao lado do modelo, o seletor de autonomia define o que o agente pode fazer sem pedir confirmação:

- **Supervisionado** — mostra cada pedido de permissão para você.
- **Semiautônomo** — executa o que já foi autorizado e pergunta no restante.
- **Totalmente autônomo** — executa até o fim usando apenas o que está autorizado, sem interromper para perguntar.

Novos workspaces começam em **Supervisionado** por padrão. Veja os detalhes em [autonomia e permissões](doc:trabalhar/autonomia-e-permissoes) e o passo a passo em [como mudar o modo padrão de execução](doc:trabalhar/modo-de-execucao).

## 4. Envie um pedido

Escreva o que precisa e pressione Enter. Exemplos:

> Resuma os arquivos desta pasta e liste os pontos que precisam de atenção.

> Crie um arquivo `resumo.md` com as decisões da reunião descritas em `notas.txt`.

> Abra o site indicado no navegador integrado e extraia a tabela de prazos.

O agente pode pedir permissão para ler arquivos, executar comandos ou abrir páginas. Responda na própria conversa.

## 5. Revise o resultado

Arquivos criados ou alterados aparecem no painel de **Arquivos** à direita. Você pode abrir, comparar e exportar o resultado antes de continuar.

## Se algo der errado

- Sem modelos disponíveis: confira o provedor e as credenciais.
- Acesso negado a uma pasta: adicione-a às pastas autorizadas.
- Resposta interrompida: verifique se o servidor de inferência está no ar e tente novamente.

Mais casos em [problemas comuns](doc:problemas/comuns).
