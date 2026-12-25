---
title: Problemas comuns
description: Soluções para os problemas mais frequentes de configuração, modelos, permissões e ajuda.
order: 1
tags: problemas, suporte, diagnóstico, erros
---
# Problemas comuns

## Não encontro uma opção nas Configurações

Use o campo **Buscar nas configurações**, no topo da barra lateral de Configurações. A busca procura nos nomes, nas descrições e nas escolhas das opções de todas as páginas, com ou sem acentos, no idioma em uso no Rocket. Clique em um resultado, ou pressione Enter para abrir o primeiro, e o Rocket abre a página e destaca a opção.

## O seletor de modelos está vazio

- Confirme se há um provedor configurado: [Pleiades](doc:configurar/pleiades) ou [provedor local](doc:configurar/provedores-locais).
- Verifique se o servidor está no ar e se o endereço está correto.
- Em provedores locais, confirme que o modelo foi baixado e que o serviço está em execução.
- Abra o menu de status no rodapé da barra lateral para ver o estado da conexão.

## O agente não consegue acessar um arquivo

Adicione a pasta às pastas autorizadas e tente novamente. Use o caminho absoluto ou a pasta do workspace como ponto de partida. Evite autorizar diretórios amplos.

## O acesso ao Pleiades falha

- Confira URL e credencial em **Biblioteca → Pleiades**.
- Verifique se o computador tem rota de rede até o servidor.
- Se a rede interna usar proxy ou certificado próprio, consulte a equipe de infraestrutura.
- O diagnóstico em **Configurações → Depuração** pode ajudar a identificar falhas de conexão.

## O navegador integrado não abre uma página

- O navegador integrado está disponível no aplicativo desktop.
- Confirme se o computador tem acesso à página desejada.
- Ações bloqueadas pelas **guardas do navegador** são intencionais; revise as regras em Configurações.
- Em ambiente offline, páginas externas não estarão acessíveis.

## A resposta demora ou é interrompida

- Verifique se o modelo ainda está carregado no servidor de inferência.
- Tente um modelo menor ou um provedor local.
- Se houver documentos grandes no workspace, desative temporariamente o RAG ou reduza o `topK`.

## Aparece a tela "O Rocket encontrou um erro inesperado"

A interface falhou, mas suas conversas e arquivos são mantidos.

1. Clique em **Recarregar**.
2. Se o erro voltar, abra **Detalhes técnicos** e clique em **Copiar detalhes** para incluir no seu relato. Nada é enviado automaticamente.
3. No aplicativo desktop, **Abrir pasta de logs** mostra os registros do servidor local, quando disponíveis.

## Onde encontrar ajuda

- A central de ajuda do app funciona offline: abra **Docs** no menu de status.
- Use **Ajuda → Enviar feedback** para relatar um problema ou sugerir melhoria. O relatório mostra o diagnóstico antes de enviar e pode ser copiado ou salvo quando não houver rede.
- Se você usa o repositório público, também pode abrir uma issue no GitHub.
