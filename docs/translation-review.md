# Revisão de traduções

As traduções para **espanhol (Espanha)** e **chinês simplificado** do app foram produzidas por máquina e não foram revisadas por falante nativo. Não as trate como finais antes dessa revisão.

## Estado atual

- `apps/app/src/i18n/locales/es.ts` e `zh.ts` ainda não cobrem todas as chaves de `en.ts`; as chaves ausentes aparecem em inglês em tempo de execução. O teste `apps/app/tests/i18n-locale-parity.test.ts` impede que o número de chaves ausentes aumente. Com `ROCKET_I18N_STRICT=1`, ele exige paridade total.
- O espanhol deve seguir a variante da Espanha (`es-ES`).

## Pendente

- Completar as chaves ausentes de `es.ts` e `zh.ts`.
- Revisão por falante nativo de espanhol (Espanha) e de chinês simplificado.
