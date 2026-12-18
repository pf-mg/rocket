# AGENTS.md

## Comunicação

- Use diagramas Mermaid apenas quando agregam valor: fluxos, arquiteturas, sequências, estados e relações que ficam mais claros visualmente.
- Não use Mermaid em tarefas simples (ex.: gerar um documento, resumos, respostas diretas); nesses casos o diagrama só adiciona ruído.

## Neutralidade e segredos

- Termos institucionais ficam fora do repositório, em `~/.neutrality/terms.txt` ou no caminho apontado por `NEUTRALITY_TERMS_FILE`. O formato está em `scripts/neutrality-terms.example.txt` (um termo literal por linha, `#` para comentário). Nunca versione a lista real.
- Rode `pnpm check:neutrality` e `pnpm check:secrets`, ou `pnpm check:repo` para os dois. A saída é redigida (caminho, linha e rótulo), sem imprimir o termo encontrado. Códigos: `0` limpo, `1` achados, `2` erro de configuração.
- Opções do scanner de neutralidade: `--tree <ref>` verifica a árvore de um commit, `--commit-message <arquivo>` verifica uma mensagem de commit e `--list-binaries` lista os binários ignorados.
- `.scan-local.txt` (padrões locais do `check-secrets`) e `.neutrality/` são ignorados pelo Git. Rode `pnpm test:checks` para os testes dos scanners.
- Hooks opcionais de pre-commit, commit-msg e pre-push estão em `.githooks/`; ative com `pnpm hooks:install`.
