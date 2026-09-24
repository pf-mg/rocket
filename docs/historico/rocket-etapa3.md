# Rocket — Especificação da Etapa 3 (fala o contrato verdadeiro)

Data: 2026-09-06
Status: implementada e provada (painel visual aguarda aceite em build dev).
Ideia: o Rocket abandona o contrato inventado (`/v1/pleiades/*` + servidor de
mentira) e fala o contrato real da Etapa 1. Onde mora cada dado:
URL + modelos no `opencode.json` do workspace (igual vLLM hoje); chave da
aplicação no cofre da engine (fluxo existente); token do painel só na descoberta.

## Itens verificáveis

### E3.1 — Adapter no contrato real

`apps/app/src/app/lib/pleiades.ts`: `PLEIADES_MODELS_PATH` → `/models`;
`readModelId` aceita `id`/`model`/`model_name`, `readModelName` aceita
`display_name`/`name`; `/v1/app-version` mantido (agora existe de verdade).
Prova: `tests/pleiades-adapter.test.ts` 19/19 + descoberta viva contra server real
(discriminação, `/models` vazio sem node, modelo listado com node).

### E3.2 — Painel com chave, batch e pt-BR

`pleiades-config.tsx`: campo passa a ser chave da aplicação (texto explica que a
inferência usa a credencial do workspace); radio vira checkboxes com `extraModels`
(1 patch, 1 reload, igual Ollama); ~20 literais viram `t("pleiades.*")` (+22 chaves
em `en` + `pt-BR`).
Prova: `i18n-audit --ci` exit 0, `app` typecheck exit 0.
Pendente: aceite visual em build dev (veredito do painel segue Incomplete até lá).

### E3.3 — Servidor de mentira aposentado

Removidos: `scripts/pleiades-test-server.mjs` + teste, `evals/worlds/pleiades.ts`,
`evals/specs/pleiades-contract.test.ts` (contrato inventado).
Prova: Etapa 1 (`pleiades-server-etapa1.test.ts`) segue 2/2 Passed; nenhum
referência restante fora do histórico de deltas.

## Fora da Etapa 3

Gravar a chave no cofre a partir do painel (hoje: fluxo existente de colar chave);
aceite visual; `GET /models` sem chave; streaming.
