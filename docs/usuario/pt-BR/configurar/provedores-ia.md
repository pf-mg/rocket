---
title: Provedores de IA
description: Conecte provedores, escolha a origem dos modelos e entenda quando a nuvem externa é usada.
order: 3
tags: provedores, modelos, nuvem externa, configuração, chave de API
---
# Provedores de IA

O Rocket usa os provedores que você configurar para conversar com modelos de IA. Em **Configurações → Provedores de IA** (também acessível pelo menu **Modelos e provedores** no rodapé da barra lateral), você vê os provedores disponíveis, conecta novos serviços e escolhe os modelos que aparecem no compositor.

<figure class="doc-figure">
  <img src="../../imagens/app/provedores-ia.webp" alt="Tela de Configurações do Rocket em Provedores de IA mostrando provedores disponíveis e um provedor conectado" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Em <strong>Configurações → Provedores de IA</strong>, gerencie os provedores disponíveis para o Rocket.</figcaption>
</figure>

## Origens dos modelos

O seletor de modelo agrupa os modelos pela origem da inferência:

- **Neste computador** — servidores locais como Ollama, LM Studio ou outro endpoint compatível com OpenAI.
- **Rede institucional** — modelos fornecidos pelo servidor [Pleiades](doc:configurar/pleiades).
- **Nuvem externa** — provedores conectados por chave de API, quando permitidos pela política de inferência.

<figure class="doc-figure">
  <img src="../../imagens/app/seletor-modelo.webp" alt="Seletor de modelo do Rocket aberto, mostrando um modelo agrupado em Nuvem externa e o modo de execução Supervisionado" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>O seletor de modelo mostra a origem de cada modelo; neste exemplo, um modelo de <strong>Nuvem externa</strong>.</figcaption>
</figure>

## Conectar um provedor

1. Abra **Configurações → Provedores de IA**.
2. Escolha a opção para adicionar ou conectar um provedor e busque pelo nome do serviço.
3. Informe a chave de API ou o token solicitado e salve.
4. Aguarde a confirmação de que o provedor foi conectado.
5. Volte à conversa e escolha um modelo no seletor do compositor.

<figure class="doc-figure">
  <img src="../../imagens/app/conectar-provedor-busca.webp" alt="Diálogo de conexão de provedor do Rocket com a busca de provedores preenchida" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Busque pelo provedor no diálogo de conexão.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/app/conectar-provedor-chave.webp" alt="Diálogo de conexão de provedor do Rocket com o campo de chave de API mascarado e o botão de salvar" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Informe a chave de API do provedor; ela aparece mascarada na interface.</figcaption>
</figure>

<figure class="doc-figure">
  <img src="../../imagens/app/provedor-conectado.webp" alt="Tela do Rocket com o aviso de confirmação de que o provedor foi conectado" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Depois de salvar, o Rocket confirma a conexão com o provedor.</figcaption>
</figure>

> [!CAUTION]
> Trate a chave de API como uma senha. Não cole chaves em prompts, issues ou capturas de tela e revogue a chave no provedor se ela for exposta.

## Nuvem externa e privacidade

Ao usar um modelo de **Nuvem externa**, o texto do pedido, os anexos e o contexto do workspace saem do seu computador e seguem para o provedor conectado. Na primeira vez que isso acontece em uma sessão, o Rocket exibe um aviso com essas informações e indica onde trocar o modelo ou configurar outros provedores.

<figure class="doc-figure">
  <img src="../../imagens/app/aviso-nuvem-externa.webp" alt="Aviso do Rocket explicando que um modelo de nuvem externa envia texto, anexos e contexto do workspace para fora do computador" loading="lazy" decoding="async" width="1600" height="1112">
  <figcaption>Aviso exibido na primeira vez que um modelo de nuvem externa é usado.</figcaption>
</figure>

Modelos locais e do Pleiades não mostram esse aviso. Se a política de inferência bloquear a nuvem externa, os provedores externos não ficam disponíveis; veja [configurar o Pleiades](doc:configurar/pleiades). Para uso offline, prefira [modelos locais](doc:configurar/provedores-locais).

Veja também [sua primeira tarefa](doc:comecar/primeira-tarefa) e [RAG do workspace](doc:recursos/rag-do-workspace).
