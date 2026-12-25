---
title: Sua primeira tarefa
description: Escolha um workspace e um modelo, envie um pedido e acompanhe o resultado.
order: 2
tags: primeira tarefa, começar, workspace, modelo
---
# Sua primeira tarefa

Em poucos passos você já consegue pedir algo ao Rocket.

## 1. Escolha ou crie um workspace

Um **workspace** é uma pasta do seu computador. O agente pode ler e escrever apenas nos locais autorizados. Na primeira abertura, o Rocket explica o que é um workspace e permite escolher uma pasta para começar e ajustar o nome do workspace; se quiser conhecer antes, use **Ver tutoriais**. Na barra lateral, escolha um workspace existente ou clique em **+** para adicionar uma pasta.

Para editar documentos que estão em outra pasta, veja [pastas autorizadas e permissões](doc:trabalhar/autonomia-e-permissoes).

<figure class="doc-figure">
  <img src="../../imagens/app/tour-boas-vindas.webp" alt="Tour guiado de boas-vindas do Rocket com um cartão explicando a área de workspaces na barra lateral" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Durante o tour guiado, o Rocket apresenta o workspace e os principais pontos da interface.</figcaption>
</figure>

## 2. Escolha um modelo

Use o seletor de modelo na caixa de mensagem. Se a lista estiver vazia ou o modelo aparecer indisponível:

- para a rede institucional, [configure o Pleiades](doc:configurar/pleiades);
- para uso offline, [configure um provedor local](doc:configurar/provedores-locais).

Na primeira vez que você envia um prompt com um modelo em nuvem externa, o Rocket mostra um aviso explicando que o texto, os anexos e o contexto do workspace saem deste computador. O diálogo também lembra onde trocar o modelo, onde configurar outros provedores em **Configurações → Provedores de IA** e como abrir o tutorial do Ollama na Biblioteca. Modelos locais e do Pleiades não mostram esse aviso.

<figure class="doc-figure">
  <img src="../../imagens/app/aviso-nuvem-externa.webp" alt="Diálogo de aviso do Rocket informando que um modelo de nuvem externa envia o texto, anexos e contexto do workspace para fora do computador" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Aviso exibido na primeira vez que um modelo de nuvem externa é usado.</figcaption>
</figure>

## 3. Escolha o modo de autonomia

Ao lado do modelo, o seletor de autonomia define o que o agente pode fazer sem pedir confirmação:

- **Supervisionado** — mostra cada pedido de permissão para você.
- **Semiautônomo** — executa o que já foi autorizado e pergunta no restante.
- **Totalmente autônomo** — executa até o fim usando apenas o que está autorizado, sem interromper para perguntar.

Novos workspaces começam em **Supervisionado** por padrão. Veja os detalhes em [autonomia e permissões](doc:trabalhar/autonomia-e-permissoes) e o passo a passo em [como mudar o modo padrão de execução](doc:trabalhar/modo-de-execucao).

<figure class="doc-figure">
  <img src="../../imagens/app/nova-sessao-workspace.webp" alt="Caixa de mensagem do Rocket com o seletor de modelo e o seletor de modo de execução Supervisionado ao lado" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>No compositor, escolha o modelo e o modo de execução antes de enviar o pedido.</figcaption>
</figure>

## 4. Envie um pedido

Escreva o que precisa e pressione Enter. Exemplos:

> Resuma os arquivos desta pasta e liste os pontos que precisam de atenção.

> Crie um arquivo `resumo.md` com as decisões da reunião descritas em `notas.txt`.

> Abra o site indicado no navegador integrado e extraia a tabela de prazos.

O agente pode pedir permissão para ler arquivos, executar comandos ou abrir páginas. Responda na própria conversa.

<figure class="doc-figure">
  <img src="../../imagens/app/sessao-executando.webp" alt="Sessão do Rocket em execução, mostrando os comandos executados e o andamento da tarefa" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Sessão em execução: o Rocket mostra os comandos executados e o andamento da tarefa.</figcaption>
</figure>

## 5. Revise o resultado

Arquivos criados ou alterados aparecem no painel de **Arquivos** à direita. Você pode abrir, comparar e exportar o resultado antes de continuar.

<figure class="doc-figure">
  <img src="../../imagens/app/resposta-concluida.webp" alt="Resposta concluída no Rocket listando os arquivos Markdown e as capas ajustados no workspace" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Resposta concluída com a lista do que foi alterado no workspace.</figcaption>
</figure>

Em tarefas longas, como este exemplo de edição de vídeo no Windows, a resposta final pode trazer um resumo do que foi feito, o arquivo gerado e um diagrama com o resultado.

<figure class="doc-figure">
  <img src="../../imagens/app/windows-resultado-video.webp" alt="Resposta final do Rocket no Windows para uma tarefa de edição de vídeo, com o resumo das etapas e um diagrama de linha do tempo do arquivo final" loading="lazy" decoding="async" width="1182" height="827">
  <figcaption>Exemplo de resultado de uma tarefa longa: resumo, arquivo gerado e diagrama.</figcaption>
</figure>

## Se algo der errado

- Sem modelos disponíveis: confira o provedor e as credenciais.
- Acesso negado a uma pasta: adicione-a às pastas autorizadas.
- Resposta interrompida: verifique se o servidor de inferência está no ar e tente novamente.

Mais casos em [problemas comuns](doc:problemas/comuns).
