# Revisão de traduções

As traduções para **espanhol (Espanha)** e **chinês simplificado** do app foram produzidas por máquina e não foram revisadas por falante nativo. Não as trate como finais antes dessa revisão.

## Estado atual

- `apps/app/src/i18n/locales/es.ts` e `zh.ts` têm todas as chaves de `en.ts`. O teste `apps/app/tests/i18n-locale-parity.test.ts` passa também com `ROCKET_I18N_STRICT=1`, que exige paridade total.
- Os textos foram traduzidos por agentes do Kiro em blocos e importados com validação de placeholders, tags, URLs e código. Restam em inglês cerca de 75 textos em `es.ts` e 24 em `zh.ts` que são nomes de produto, comandos, URLs, rótulos técnicos (por exemplo `Template Studio`, `OAuth`, `npx -y @modelcontextprotocol/server-sequential-thinking`, `vLLM qwen38 (institucional)`) ou termos mantidos de propósito (`Skills`, `Plugins`).
- O espanhol deve seguir a variante da Espanha (`es-ES`).

## Pendente

- Revisão por falante nativo de espanhol (Espanha) e de chinês simplificado.

## Decisões de terminologia
Uma passada de consistência fixou um termo por conceito nos valores traduzidos. Ela só alterou valores cuja fonte em inglês contém o termo e não tocou em placeholders, tags, código, URLs nem identificadores. Foram 29 valores em `es.ts` e 52 em `zh.ts`.

| Termo | es-ES | zh-CN |
|---|---|---|
| Composer | `editor` (não "compositor") | 编辑器 |
| Skills | `skill`, `skills` (o cabeçalho do arquivo mantém Skills e Plugins sem tradução) | 技能 |
| Plugin | `plugin`, `plugins` | 插件 |
| Prompt | `prompt`, `prompts` | 提示词 |
| Artifacts | artefactos | 工件 |
| Callback | `callback` (masculino) | 回调 |
| Worker | `worker`, `workers` | Worker |
| Token (uso de LLM) | `token`, `tokens` | Token |
| Token (credencial) | `token` | 令牌 |
| Canary | canarios (uso único, "canarios de plugins") | 金丝雀 |
| Hover | "pasar el ratón" | 悬停 |
| Read, Write | lectura, escritura; leer, escribir | 读取 e 写入 em ações de arquivo e permissão; 只读, 可写 e 已读 ficam como palavras fixas |

Na primeira importação, 16 textos do app foram rejeitados (8 em es, 8 em zh) e refeitos numa segunda passada. Seis em es e seis em zh foram aceitos. A regra do validador que marcava "archivar" como americanismo foi removida porque "archivar" é uso normal na Espanha, e a regra de URL passou a ignorar o ponto final colado à URL. Ficaram em inglês, de propósito, o comando `npx -y @modelcontextprotocol/server-sequential-thinking` e o rótulo `vLLM qwen38 (institucional)` (já em português na origem).