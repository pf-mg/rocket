# Capturas de instalação — lista para produção

> **Status (22/12/2026):** as capturas do **macOS** e do **Windows** foram recebidas, convertidas para WebP e aplicadas aos artigos de instalação e de funcionalidades. As imagens de instalação ficam em `docs/usuario/imagens/instalacao/` e as do app em `docs/usuario/imagens/app/`. Permanecem pendentes apenas as variantes em inglês (`-en`). As capturas do workspace de edição de vídeo no Windows foram usadas em Autonomia e permissões e em Sua primeira tarefa; as que exibiam nome de usuário/caminho pessoal ou rosto em vídeo não foram publicadas.

Lista atualizada das capturas necessárias para os artigos de instalação:

- pt-BR: `docs/usuario/pt-BR/instalar/macos.md` e `windows.md`
- en: `docs/usuario/en/instalar/macos.md` e `windows.md`

Os espaços ainda pendentes estão nos artigos como comentários `<!-- captura pendente: ... -->`.
Enquanto as imagens não existem, nenhum placeholder vazio é exibido ao usuário.

## Nomenclatura

- Versão em português: `<nome>.png` — usada nos artigos pt-BR.
- Versão em inglês: `<nome>-en.png` — usada nos artigos em inglês.

Se não houver ambiente em inglês na primeira rodada, usar a versão em português também nos artigos em inglês e registrar a pendência para recaptura.

## Regras gerais

- Capturar em máquina/conta limpa, em tema claro, sem dados pessoais, nomes de usuário, e-mails, caminhos pessoais, notificações ou outros aplicativos visíveis.
- No macOS, usar o arquivo DMG da release pública atual; no Windows, usar Windows 10 ou 11 x64 limpo e baixar o instalador pelo navegador para acionar o SmartScreen.
- Salvar o PNG original do Shottr em Retina (2x) sem redimensionar.
- Exportar para WebP no site (a fazer depois da captura): largura ~1200–1440 px para janelas/diálogos completos e ~720–900 px para recortes; buscar menos de ~250 KB por imagem.
- Não aplicar moldura ou sombra no Shottr; o CSS do site aplica borda, raio e sombra.
- Anotações opcionais: no máximo uma seta ou caixa por imagem, na cor `#8a6a12`, ou entregar a captura limpa.
- O nome do arquivo e a versão aparecem na captura; a legenda no artigo explica que a versão pode variar.

## macOS Apple Silicon — 7 capturas

Arquivos em `docs/usuario/imagens/instalacao/`:

| Arquivo pt-BR | Arquivo en | Momento | O que destacar | Prioridade |
|---|---|---|---|---|
| `macos-01-dmg-arrastar.png` | `macos-01-dmg-arrastar-en.png` | Janela do DMG aberta, com o ícone Rocket e o atalho da pasta Aplicativos | Seta indicando arrastar Rocket para Aplicativos | Essencial |
| `macos-02-aviso-mover-para-lixo.png` | `macos-02-aviso-mover-para-lixo-en.png` | Diálogo “O Item Rocket… Não Foi Aberto” / “The Item Rocket… Was Not Opened” | Destacar **OK**; indicar claramente para não clicar em **Mover para o Lixo / Move to Trash** | Essencial |
| `macos-03-ajustes-privacidade-seguranca.png` | `macos-03-ajustes-privacidade-seguranca-en.png` | Janela completa de Ajustes do Sistema → Privacidade e Segurança → Segurança | Aviso do Rocket bloqueado e botão **Abrir Mesmo Assim / Open Anyway** | Essencial |
| `macos-04-abrir-mesmo-assim-detalhe.png` | `macos-04-abrir-mesmo-assim-detalhe-en.png` | Recorte ampliado da linha “O app Rocket… foi bloqueado para proteger o Mac” / “The app Rocket… was blocked to protect your Mac” | Botão **Abrir Mesmo Assim / Open Anyway** em destaque | Recomendada |
| `macos-05-autenticacao.png` | `macos-05-autenticacao-en.png` | Prompt de Touch ID ou senha do macOS depois de clicar em Abrir Mesmo Assim | Pedido de autenticação do sistema | Opcional |
| `macos-06-boas-vindas.png` | `macos-06-boas-vindas-en.png` | Tela **Boas-vindas ao Rocket**, com a explicação do que é um workspace, botão **Escolher uma pasta para começar** e link **Ver tutoriais** | Tela completa e legível; sem dados pessoais | Recomendada |
| `macos-07-app-workspace.png` | `macos-07-app-workspace-en.png` | Tela principal do Rocket rodando normalmente, com um workspace aberto, barra lateral de workspaces e sessões, conversa e painel de arquivos | Workspace de demonstração com nome neutro e conteúdo fictício | Recomendada |

Cuidados específicos do macOS:

- Capturar a pasta **Aplicativos** e o DMG montado, sem mostrar o Desktop pessoal.
- No diálogo de bloqueio, manter visíveis o título, o texto de aviso e os dois botões.
- Não capturar alertas de atualização do sistema, notificações ou Spotlight.
- O botão **Abrir Mesmo Assim** fica disponível por cerca de uma hora após a tentativa de abertura; fazer a captura dentro desse período.

## Windows x64 — 6 capturas

Arquivos em `docs/usuario/imagens/instalacao/`:

| Arquivo pt-BR | Arquivo en | Momento | O que destacar | Prioridade |
|---|---|---|---|---|
| `windows-01-smartscreen.png` | `windows-01-smartscreen-en.png` | Tela azul “O Windows protegeu seu PC” / “Windows protected your PC” | Botão **Mais informações / More info** | Essencial |
| `windows-02-smartscreen-detalhes.png` | `windows-02-smartscreen-detalhes-en.png` | SmartScreen expandido, mostrando o nome do app e “Editor desconhecido / Unknown publisher” | Botão **Executar assim mesmo / Run anyway** e o aviso de publicador desconhecido | Essencial |
| `windows-03-uac.png` | `windows-03-uac-en.png` | Prompt do Controle de Conta de Usuário perguntando se o Rocket pode fazer alterações | Nome Rocket e botão **Sim / Yes** | Recomendada |
| `windows-04-instalador.png` | `windows-04-instalador-en.png` | Tela final do instalador MSI com a conclusão | Conclusão da instalação | Opcional |
| `windows-05-boas-vindas.png` | `windows-05-boas-vindas-en.png` | Tela **Boas-vindas ao Rocket**, com a explicação do que é um workspace, botão **Escolher uma pasta para começar** e link **Ver tutoriais** | Tela completa e legível; sem dados pessoais | Recomendada |
| `windows-06-app-workspace.png` | `windows-06-app-workspace-en.png` | Tela principal do Rocket rodando normalmente, com um workspace aberto, barra lateral de workspaces e sessões, conversa e painel de arquivos | Workspace de demonstração com nome neutro e conteúdo fictício | Recomendada |

Cuidados específicos do Windows:

- Usar o MSI `Rocket-win-x64-<versão>.msi` como fluxo principal. O `.exe` (NSIS) não precisa de captura própria; só registrar em texto se o diálogo mudar.
- Baixar o instalador pelo navegador dentro da máquina/VM limpa para que o SmartScreen seja acionado.
- Cuidado com o nome de usuário do Windows em barras de título, menus Iniciar e caminhos; usar conta de teste com nome neutro.
- Não capturar barra de tarefas com aplicativos pessoais, área de notificação ou notificações do sistema.

## Depois de capturar

1. Salvar os arquivos nesta pasta com os nomes exatos da tabela.
2. Em cada artigo, substituir o comentário `<!-- captura pendente: <arquivo> ... -->` por um bloco `<figure class="doc-figure">` com `<img>` (usando `../../imagens/instalacao/<arquivo>`, `loading="lazy"`, `decoding="async"`, `alt` e dimensões) e `<figcaption>`.
3. Para as versões em inglês, apontar para o arquivo `-en.png`.
4. Rodar `pnpm docs:build` e `pnpm docs:site`; o build do site copia automaticamente as imagens referenciadas para `assets/imagens/instalacao/`.
