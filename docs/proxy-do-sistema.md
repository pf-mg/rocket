# Proxy do sistema para a engine

O Rocket pode encaminhar conexões HTTP e HTTPS da engine OpenCode v1 gerenciada pelas configurações de proxy do sistema operacional, inclusive decisões de PAC por destino. A implementação adapta o encaminhador do OpenWork [#7558](https://github.com/different-ai/openwork/pull/7558), sem depender do Den ou de seus controles de nuvem.

O recurso está **desativado por padrão** enquanto é validado no ambiente institucional. Para habilitá-lo, inicie o Rocket com `ROCKET_USE_SYSTEM_PROXY=1` no ambiente do processo. Por exemplo, em desenvolvimento:

```sh
ROCKET_USE_SYSTEM_PROXY=1 pnpm dev
```

No Windows (PowerShell):

```powershell
$env:ROCKET_USE_SYSTEM_PROXY = "1"
pnpm dev
```

Reinicie a engine após mudar essa variável. Se já houver `HTTP_PROXY`, `HTTPS_PROXY` ou `ALL_PROXY` (inclusive em minúsculas) no ambiente da engine, essa configuração explícita prevalece e o encaminhador do Rocket não é usado. Quando usado, o encaminhador preserva `NO_PROXY` e acrescenta os endereços de loopback; isso mantém as conexões internas locais fora do proxy. A configuração de proxy por aba do navegador embutido é independente.

O encaminhador local escuta apenas em `127.0.0.1`, exige uma credencial aleatória por execução e a omite dos diagnósticos da engine. Consulta o Chromium para decidir o destino a cada requisição. Uma resposta `DIRECT` do sistema permite conexão direta; se a consulta falhar ou retornar apenas tipos não suportados, a requisição falha. Uma recusa do proxy upstream é devolvida ao cliente. No caso de conexões HTTPS via CONNECT, o PAC é consultado com a origem, pois o caminho está criptografado.

## Limites

- Aplica-se à engine v1 iniciada pelo desktop e a programas que ela iniciar **quando esses programas respeitam** as variáveis de proxy. Não reconfigura uma engine externa, a v2 experimental nem todas as conexões dos serviços de fundo do Rocket.
- O encaminhador suporta rotas HTTP, HTTPS e SOCKS5 sem autenticação; não fornece credenciais ao proxy institucional e não implementa SOCKS4. Um proxy corporativo que exija autenticação integrada ou credenciais precisa de configuração externa apropriada.
- O mecanismo não altera a validação TLS: certificados de uma inspeção corporativa precisam ser confiáveis no runtime. A integração real com o proxy, o PAC e a cadeia de certificados da instituição ainda precisa ser validada no ambiente de destino.
- Como no upstream, em requisições HTTP simples a primeira rota utilizável é escolhida; a tentativa de rotas alternativas está implementada para túneis CONNECT. A resolução do sistema é refeita por conexão, mas a ativação e as variáveis de ambiente são definidas na inicialização da engine.
