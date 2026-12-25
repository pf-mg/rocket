# Avisos e origem do código

## Origem

O Rocket é um projeto derivado da parte aberta do
[OpenWork](https://github.com/different-ai/openwork), da Different AI, Inc.,
licenciada sob MIT. O código foi importado como base e depois evoluiu de forma
independente neste repositório. O histórico de commits daqui começa na
importação e não inclui o histórico do projeto original; este repositório não
é um *fork* do GitHub.

Por isso o código preserva nomes internos herdados do upstream, como os pacotes
`@openwork/*`, para reduzir diferenças ao comparar com o projeto original.

O diretório `ee/` do OpenWork, que o upstream distribui sob uma licença própria
e não MIT, **não faz parte** do Rocket. Nenhum arquivo deste repositório está
sob essa licença.

## O que o Rocket acrescenta

- integração com o [Pleiades](https://github.com/pf-mg/pleiades) e o
  [Rocket-Web](https://github.com/pf-mg/rocket-web);
- identidade visual, textos e perfil de uso próprios;
- empacotamento e distribuição para macOS Apple Silicon e Windows x64, com os
  fluxos de release descritos em [CODE_SIGNING.md](CODE_SIGNING.md).

## Licença

O código do Rocket e o código herdado do OpenWork estão sob a licença MIT
descrita em [LICENSE](LICENSE), que mantém o aviso de copyright da Different AI
e acrescenta o dos colaboradores do Rocket.

## Componentes de terceiros

Dependências e componentes incorporados mantêm as licenças originais de cada
autor. Isso inclui, entre outros, o motor
[OpenCode](https://github.com/sst/opencode), o Electron e as bibliotecas
listadas nos arquivos de dependências do projeto. Os pacotes de instalação
distribuem os avisos de licença exigidos por esses componentes.

A visualização de Word e PowerPoint usa o
[docx-preview](https://github.com/VolodymyrBaydalka/docxjs) e o
[pptx-renderer](https://github.com/aiden0z/pptx-renderer), ambos sob
Apache-2.0. O pptx-renderer inclui o
[mtx-decompressor](https://github.com/ChristopherVR/mtx-decompressor), sob
MPL-2.0, usado sem alterações; o código-fonte está no endereço do projeto.

## English summary

Rocket is derived from the open-source (MIT) part of
[OpenWork](https://github.com/different-ai/openwork) by Different AI, Inc. The
code was imported as a base and has since evolved independently; this
repository is not a GitHub fork and its commit history starts at the import.
OpenWork's `ee/` directory, which the upstream ships under a separate non-MIT
license, is not part of Rocket and no file here is under that license. The whole
repository is MIT-licensed (see `LICENSE`); third-party components keep their
own licenses.