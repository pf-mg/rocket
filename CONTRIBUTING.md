# Contribuindo com o Rocket

## Documentação de usuário e ajuda no app

A fonte única da documentação de usuário fica em `docs/usuario/`:

- `pt-BR/` e `en/` devem manter exatamente os mesmos slugs de artigo.
- Imagens ficam em `docs/usuario/imagens/` e são referenciadas pelo mesmo caminho relativo nos dois idiomas.
- Links entre artigos usam o esquema `doc:<slug>`, por exemplo `[Configurar o Pleiades](doc:configurar/pleiades)`.
- O frontmatter exige `title`, `description`, `order` e `tags`.

Depois de alterar artigos, regenere os manifestos versionados:

```sh
pnpm docs:build
```

Valide sem alterar arquivos (usado no CI):

```sh
pnpm docs:check
```

Para gerar o site público localmente:

```sh
SITE_SKIP_CONTRIBUTORS=1 SITE_BASE_PATH=/ pnpm docs:site
python3 -m http.server 4173 --directory apps/site/dist
```

### Regra de manutenção

Toda mudança de tela, fluxo ou comportamento de usuário atualiza a documentação correspondente em `docs/usuario/` e, quando aplicável, os passos do tour guiado no mesmo pull request. Mudanças de interface também devem manter as chaves novas em `apps/app/src/i18n/locales/pt-BR.ts` e `en.ts`.

### Prints e dados de demonstração

Capturas e exemplos nunca podem conter dados reais ou internos: use um workspace/perfil de demonstração com nomes fictícios, sem e-mails, caminhos pessoais, URLs internas do Pleiades ou tokens.

## Adicionar um novo idioma à documentação

1. Crie `docs/usuario/<locale>/` com os mesmos slugs de `pt-BR/`.
2. Em `docs/usuario/locales.json`, preencha `label`, `shortLabel`, `sections` e mude `enabled` para `true`. Para idiomas de escrita da direita para a esquerda, use `"dir": "rtl"`.
3. Rode `pnpm docs:build` e valide a paridade com `pnpm docs:check`.
4. Atualize os textos de interface do site em `apps/site/src/site.js`/`build-site.mjs` (o app usa as chaves de `apps/app/src/i18n/locales/`). Enquanto um idioma não estiver habilitado, o app e a ajuda usam o idioma de fallback (`en`).
