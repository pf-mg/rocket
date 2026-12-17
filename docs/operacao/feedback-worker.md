---
up:
  - "[[rocket]]"
---
# Implantar o Feedback Worker

O formulário de feedback do Rocket funciona offline com **Copiar** e **Salvar .md**. O botão **Enviar** só aparece quando o app é compilado com `VITE_ROCKET_FEEDBACK_URL` apontando para um Worker publicado.

O Worker recebe o relatório e cria uma issue em um repositório privado do GitHub. Não é necessário criar caixa de e-mail nem exigir conta GitHub do usuário.

## 1. Repositório privado de feedback

1. No GitHub, crie um repositório privado na organização `pf-mg`, por exemplo `rocket-feedback`.
2. Crie um token fine-grained em **Settings → Developer settings → Personal access tokens → Fine-grained tokens**:
   - Repository access: apenas `pf-mg/rocket-feedback`.
   - Permissions: **Issues: Read and write**; **Metadata: Read-only** (obrigatória).
   - Guarde o token; ele será usado como segredo do Worker.

## 2. Publicar o Worker

Pré-requisito: conta Cloudflare (plano gratuito atende).

```sh
cd services/feedback-worker
npx wrangler login
npx wrangler secret put GITHUB_TOKEN
npx wrangler deploy
```

O `wrangler.toml` já define `GITHUB_REPO = "pf-mg/rocket-feedback"`. Se usar outro repositório, ajuste a variável.

O deploy imprime a URL pública do Worker, algo como `https://rocket-feedback.<seu-subdominio>.workers.dev`.

### Rate limit opcional

Sem KV, o Worker ainda valida tamanho e campos e depende do limite padrão da Cloudflare. Para limitar um envio por minuto por IP:

```sh
npx wrangler kv namespace create RATE_LIMIT
```

Descomente o bloco `[[kv_namespaces]]` em `wrangler.toml`, preencha o `id` retornado e faça novo deploy.

## 3. Ligar o botão Enviar no app

Compile o app definindo a URL do Worker:

```sh
VITE_ROCKET_FEEDBACK_URL="https://rocket-feedback.<seu-subdominio>.workers.dev" pnpm build
```

Em builds empacotados, defina a variável no ambiente de build/empacotamento. Sem ela, o botão **Enviar** fica oculto e o fluxo local continua funcionando.

## 4. Testar

1. Abra o Rocket → **Ajuda → Enviar feedback**.
2. Escreva uma mensagem de teste e confira a prévia do relatório.
3. Clique em **Enviar**.
4. Confirme se a issue apareceu no repositório privado.

Também é possível testar com `curl`:

```sh
curl -X POST "https://rocket-feedback.<seu-subdominio>.workers.dev" \
  -H "content-type: application/json" \
  -d '{"schema":1,"kind":"idea","message":"Teste de feedback","environment":{"appVersion":"dev","locale":"pt-BR","platform":"desktop","os":"macos","online":true}}'
```

## Segurança e privacidade

- O token do GitHub fica apenas como segredo do Worker; nunca é embutido no app.
- O relatório é sanitizado no app e novamente no Worker (tokens Bearer/JWT/apikeys conhecidos são redigidos).
- O Worker limita o corpo a 16 KB e valida o formato do relato.
- O CORS é aberto porque o endpoint é público e sem cookies; a proteção contra abuso é o limite de taxa e o limite de tamanho.
- Não há envio automático: o usuário precisa abrir o formulário e clicar em **Enviar**.
