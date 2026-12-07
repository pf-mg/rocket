---
up:
  - "[[rocket]]"
---
# Biblioteca de prompts e variáveis

A Biblioteca de Prompts do Rocket guarda textos reutilizáveis e os disponibiliza em **todos os workspaces do usuário**. Os prompts são armazenados no perfil local do aplicativo, não dentro de um workspace. Para backup ou compartilhamento manual, use a exportação/importação em JSON.

## Onde encontrar

- **Composer:** menu `+` → **Prompts**.
- **Mensagem do usuário:** ícone de marcador na barra de ações ou menu de contexto → **Salvar como prompt**.
- **Configurações:** **Biblioteca de Prompts**, na seção **Global**.

## Salvar um prompt

1. No composer, escolha `+` → **Prompts** → **Salvar como prompt** para usar o texto atual.
2. Ou abra o menu de contexto de uma mensagem do usuário e escolha **Salvar como prompt**.
3. Informe nome, descrição, tags e conteúdo.
4. Se o conteúdo tiver variáveis, configure-as no painel visual antes de salvar.

## Filtros e organização

No topo da seção **Prompts** do menu `+`:

- a busca textual pode ser combinada com uma ou mais **tags**;
- **Favoritos** e **Recentes** aparecem antes da lista completa;
- cada prompt mostra a contagem de usos e a última utilização, quando disponível;
- os mesmos indicadores aparecem em **Configurações → Biblioteca de Prompts**.

## Formulário ao inserir

O formulário dinâmico aparece quando um prompt é inserido **a partir da Biblioteca de Prompts**. Ele não é acionado quando o usuário digita `{{variavel}}` manualmente no composer.

- Variáveis obrigatórias aparecem com `*`.
- Variáveis com valor padrão já vêm preenchidas.
- Variáveis opcionais podem ficar vazias.
- O texto final aparece em **Pré-visualização** antes da inserção.
- **Inserir** coloca o texto no cursor do composer.
- **Inserir e enviar** faz a inserção e dispara o envio em uma única ação.

## Duplicatas

Ao salvar um prompt cujo nome ou conteúdo já exista, o Rocket mostra um aviso. É possível cancelar ou escolher **Salvar mesmo assim**. A comparação ignora diferenças de caixa, acentos e espaços repetidos.

## Formatos de variável

### Texto padrão

```text
{{cliente}}
```

Gera um campo de texto curto.

### Texto longo

Inferido pelo nome:

```text
{{Descrição do projeto}}
{{Texto de abertura}}
{{Observações}}
{{Justificativa}}
```

Também pode ser explícito:

```text
{{descricao:textarea}}
```

Nomes iniciados por `Texto`, `Descrição`, `Detalhes`, `Observações`, `Justificativa`, `Comentário`, `Resumo` ou `Contexto` são tratados como texto longo.

### Número

Inferido pelo nome:

```text
{{Número de páginas}}
{{Quantidade}}
{{Qtd}}
{{Quantos itens}}
{{Total}}
```

Também pode ser explícito:

```text
{{quantidade:number}}
```

Nomes iniciados por `Número`, `Número de`, `Qtd`, `Quantidade`, `Quantos`, `Quantas` ou `Total` são tratados como número.

### Seleção

Lista de opções separadas por `/`:

```text
{{setor|Comercial/Operações/TI}}
```

Também aceita:

```text
{{setor:Comercial/Operações/TI}}
{{setor:select=Comercial/Operações/TI}}
```

As opções podem ter espaços e acentos. O formulário mostra uma lista suspensa.

### Sim/Não

Inferido pelo nome:

```text
{{Fazer backup? (sim/não)}}
{{Confirmar exclusão?}}
{{Deseja continuar?}}
```

Também pode ser explícito:

```text
{{confirmar:boolean}}
```

Nomes que contêm `sim/não` ou `sim ou não` são tratados como sim/não. Perguntas iniciadas por `Fazer`, `Confirmar`, `Deseja`, `Incluir`, `Usar`, `Ativar`, `Aplicar`, `Gerar` ou `Enviar` também são tratadas assim quando terminam com `?`.

O formulário mostra as opções **Sim** e **Não**.

## Painel visual de variáveis

No editor do prompt, cada variável detectada recebe uma configuração visual:

| Campo | Efeito |
|---|---|
| **Tipo** | Texto, texto longo, número, seleção ou sim/não. |
| **Rótulo** | Nome exibido no formulário de inserção. |
| **Opções** | Lista separada por `/` quando o tipo é seleção. |
| **Obrigatória** | Exige preenchimento antes de inserir. |
| **Valor padrão** | Preenche o campo automaticamente. |

O painel visual prevalece sobre a sintaxe do texto. A sintaxe avançada continua funcionando e serve como fallback quando o prompt é copiado sem os metadados do app.

## Exemplo completo

Conteúdo do prompt:

```text
Analise o projeto {{Descrição do projeto}} para o setor {{setor|Comercial/Operações/TI}}.
Considere {{Número de páginas}} páginas e {{Fazer resumo executivo? (sim/não)}}.
```

Configuração esperada:

- `Descrição do projeto`: texto longo, obrigatório.
- `setor`: seleção com Comercial, Operações e TI.
- `Número de páginas`: número.
- `Fazer resumo executivo? (sim/não)`: sim/não.

## Limites e compatibilidade

- Nomes de variáveis aceitam espaços, acentos, pontos, hífens e sublinhados.
- O delimitador é sempre `{{` e `}}`. Formatos como `{variavel}` ou `[variavel]` não são reconhecidos.
- Evite `:` no nome da variável quando não estiver usando uma anotação de tipo ou opções.
- Prompts antigos com `{{cliente}}` continuam válidos.
- Prompts com sintaxe explícita continuam válidos sem abrir o editor visual.
- A exportação/importação JSON preserva os metadados das variáveis.
- Copiar apenas o texto do prompt não preserva rótulo, obrigatoriedade ou valor padrão; a sintaxe embutida de tipo/opções continua valendo.
- Limites atuais: até 500 prompts, 200.000 caracteres por prompt, 120 caracteres no nome, 500 na descrição e 12 tags por prompt.

## Diagnóstico rápido

Se o formulário não aparecer ao inserir um prompt:

1. Confirme que o prompt foi inserido pela Biblioteca, não digitado manualmente.
2. Confirme os delimitadores `{{` e `}}`.
3. Abra o prompt em **Configurações → Biblioteca de Prompts** e verifique se as variáveis aparecem no painel visual.
4. Se a variável não for detectada, remova caracteres inválidos do nome ou use a anotação explícita de tipo.
