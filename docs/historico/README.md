# Histórico do Rocket no PleiadesRocket

O backup `PleiadesRocket-backup` estava no commit `0818b59623d55a110931219603fd3596eff6763e` (`main`) em 2026-09-24. A [especificação da Etapa 3](rocket-etapa3.md) foi copiada sem alterações: ela descreve o **cliente Rocket** e sua integração com o Pleiades no projeto antigo. O build, o typecheck e os 19 testes locais do adapter passaram após a importação; a prova contra uma instância externa do Pleiades e o aceite visual ainda estão pendentes.

## Deltas do harness a considerar

O registro completo de origem é `PleiadesRocket-backup/docs/pleiades-spec/REGISTRO-DELTAS.md`. Na migração para este repositório, examinar especialmente:

| Entradas de origem | Tema no Rocket |
|---|---|
| D002–D004 | Marca, pt-BR, destinos de inferência e serviços externos |
| D005, D007–D014, D019 | Adapter, configuração e perfil local do Rocket |
| D015–D044 | Interface, traduções, ícones, biblioteca, modelos e extensões do harness |
| D052–D053 | Contrato real com o Pleiades externo e estado do painel |

Os registros D045–D051 tratam da implementação e das provas internas do servidor e dos nodes. Eles permanecem no backup como fonte para o futuro projeto `pleiades`; **não são entregas nem documentação ativa do Rocket**. Os planos v2/v3 combinados também permanecem no backup para consulta de proveniência.

Para o estado atual deste repositório, consulte o [README](../../README.md), o [roadmap](../../ROADMAP.md) e as [decisões](../DECISIONS.md).
