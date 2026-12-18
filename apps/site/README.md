# Site público do Rocket

Gerado a partir de `docs/usuario/` e publicado no GitHub Pages.

## Desenvolvimento local

```sh
pnpm docs:build
SITE_SKIP_CONTRIBUTORS=1 SITE_BASE_PATH=/ node scripts/user-docs/build-site.mjs
python3 -m http.server 4173 --directory apps/site/dist
```

Abra `http://localhost:4173/` para pt-BR e `http://localhost:4173/en/` para inglês.

## Publicação

O workflow `.github/workflows/pages.yml` roda em todo push para `main`:

1. valida `docs/usuario/` e o manifesto gerado;
2. gera o site em `apps/site/dist`;
3. publica no GitHub Pages.

Configuração do repositório: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

Variáveis opcionais do repositório (**Settings → Secrets and variables → Actions → Variables**):

- `SITE_BASE_PATH` — padrão `/rocket/`; use `/` com domínio próprio.
- `SITE_ORIGIN` — padrão `https://pf-mg.github.io`.

Os contribuidores são lidos da API do GitHub durante o build com o `GITHUB_TOKEN` do workflow.
