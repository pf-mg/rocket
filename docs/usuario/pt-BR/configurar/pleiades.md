---
title: Configurar o Pleiades
description: Conecte o Rocket ao servidor institucional de inferência e selecione os modelos disponíveis.
order: 1
tags: pleiades, provedores, institucional, modelos
---
# Configurar o Pleiades

O **Pleiades** é o serviço institucional de inferência distribuída. O Rocket atua como cliente: consulta a lista de modelos e envia as conversas ao servidor configurado.

## Antes de começar

Você precisa do endereço do servidor e das credenciais fornecidas pela equipe que opera o Pleiades. O servidor deve estar acessível na rede do seu computador.

## Passo a passo

1. Abra o menu de status no rodapé da barra lateral e escolha **Configurar Pleiades**.  
   Também é possível chegar pelo ícone de configurações: **Biblioteca → Pleiades**.
2. Na seção **Servidor Pleiades**, informe a URL do servidor e a credencial da aplicação.
3. Aguarde a verificação. Quando a conexão for concluída, o Rocket lista os modelos oferecidos pelo Pleiades.
4. Escolha o modelo no seletor da caixa de mensagem. Modelos do Pleiades aparecem com origem **Rede institucional**.

## Política de inferência

Em **Biblioteca → Pleiades → Configuração → Política de inferência** você define se provedores de nuvem externa podem ser usados. O acompanhamento da política do Pleiades permite que a própria instituição decida isso para a sua instalação.

Se a nuvem externa estiver bloqueada, os modelos do Pleiades e os modelos locais continuam funcionando.

## Problemas comuns

- **Servidor não configurado** — confira URL e credencial; salve novamente.
- **Modelos não aparecem** — verifique se o servidor está no ar e se a credencial tem acesso à lista de modelos.
- **Erro de certificado em rede interna** — talvez seja necessário configurar o proxy ou os certificados do sistema; fale com a equipe de infraestrutura.

Se precisar trabalhar sem rede, veja [provedores locais](doc:configurar/provedores-locais).
