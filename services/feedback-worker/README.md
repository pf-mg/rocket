# Feedback Worker

Cloudflare Worker que recebe o feedback do Rocket e cria uma issue em um repositório privado do GitHub.

- `src/index.mjs`: Worker (`POST /`, JSON do formulário de feedback do app).
- `wrangler.toml`: configuração do Worker e variável `GITHUB_REPO`.
- Segredos esperados: `GITHUB_TOKEN` (fine-grained, somente Issues read/write no repositório de feedback).
- Opcional: binding KV `RATE_LIMIT` para limitar um envio por minuto por IP.

Passo a passo de implantação em [`docs/operacao/feedback-worker.md`](../../docs/operacao/feedback-worker.md).
