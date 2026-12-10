# ROCKET + PLEIADES

## Uma nova arquitetura de inferência e colaboração em Inteligência Artificial

*Do ambiente individual de trabalho à inteligência computacional distribuída.*

---

# Dois projetos. Uma visão integrada.

Estamos desenvolvendo duas soluções complementares para ampliar o acesso e o uso de Inteligência Artificial.

**ROCKET**
- Um ambiente de trabalho para aplicações e agentes de IA.
- Conecta usuários aos serviços de inferência.
- Funciona como um harness desktop.

**PLEIADES**
- Uma infraestrutura de inferência distribuída.
- Integra máquinas e GPUs de diferentes colaboradores.
- Transforma capacidade computacional dispersa em um recurso compartilhado.

**A ideia central:** separar o ambiente de trabalho da infraestrutura que fornece inteligência computacional.

---

# ROCKET

## O ambiente de trabalho para IA

O Rocket é um aplicativo desktop que funciona como um *harness*: um ambiente integrado para utilizar modelos, ferramentas, agentes e serviços de Inteligência Artificial.

**O que ele oferece:**

- Um ambiente unificado para trabalhar com IA.
- Acesso a diferentes modelos e serviços de inferência.
- Integração com infraestruturas locais ou distribuídas.
- Possibilidade de incorporar ferramentas e capacidades especializadas.

**Uma característica importante:**

O Rocket não precisa executar os modelos localmente. Ele pode consumir a capacidade computacional de servidores especializados.

---

# PLEIADES

## Uma infraestrutura de inferência distribuída

O Pleiades permite aproveitar o poder computacional de diversas máquinas, conectadas em uma infraestrutura colaborativa.

**Como funciona:**

1. Máquinas participantes disponibilizam suas GPUs.
2. Essas máquinas funcionam como *workers*.
3. O Pleiades coordena e disponibiliza os recursos de inferência.
4. Aplicações como o Rocket podem consumir essa capacidade.

**O diferencial:**

Em vez de depender exclusivamente de um grande servidor, podemos construir uma infraestrutura composta por múltiplos recursos computacionais.

---

# Arquitetura integrada

## Como os componentes trabalham juntos

```mermaid
flowchart TB
    subgraph CLIENTS["CLIENTES"]
        direction LR
        R["Rocket<br/>Desktop Harness"]
        RW["Rocket Web<br/>Open WebUI"]
        U["Outros clientes"]
    end

    subgraph P["PLEIADES — INFERÊNCIA DISTRIBUÍDA"]
        ORQ["Orquestração<br/>e coordenação"]
        subgraph WORKERS["WORKERS COLABORATIVOS"]
            direction LR
            W1["Worker 01<br/>GPU local"]
            W2["Worker 02<br/>GPU local"]
            W3["Worker 03<br/>GPU local"]
            WN["Worker N<br/>GPU local"]
        end
        ORQ --> W1
        ORQ --> W2
        ORQ --> W3
        ORQ --> WN
    end

    subgraph INFRA["SERVIDOR DE INFERÊNCIA"]
        H["Servidor com 4 GPUs NVIDIA H200"]
        V["vLLM"]
        S["Outros serviços e modelos"]
        H --> V
        H --> S
    end

    R -->|"Distribuído"| ORQ
    U --> ORQ
    RW -.->|"Integração"| ORQ
    H <-->|"Integração: worker de alta capacidade"| ORQ

    classDef client fill:#dceafe,stroke:#2563eb,color:#172554
    classDef pleiades fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef worker fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef infra fill:#ede9fe,stroke:#7c3aed,color:#3b0764

    class R,RW,U client
    class ORQ pleiades
    class W1,W2,W3,WN worker
    class H,V,S infra
```

---

# Dois caminhos para utilizar IA

## A mesma aplicação pode acessar diferentes infraestruturas

**1. Inferência centralizada**

O Rocket ou Rocket Web acessa diretamente o servidor equipado com quatro GPUs H200.

- Modelos executados em infraestrutura de alto desempenho.
- Serviços centralizados.
- Controle direto sobre os recursos.

**2. Inferência distribuída**

O Rocket utiliza o Pleiades, que coordena a capacidade computacional de diversos workers.

- Aproveitamento de GPUs disponíveis em diferentes máquinas.
- Ampliação da capacidade computacional agregada.
- Possibilidade de incorporar novos participantes.

**Um terceiro cenário:** o próprio servidor H200 pode integrar o Pleiades como um worker de alta capacidade, mantendo também a possibilidade de atendimento direto.

---

# Por que abrir o código no GitHub?

## Um projeto institucional precisa sobreviver aos seus desenvolvedores

Hoje, os projetos são desenvolvidos por uma equipe muito pequena, dedicada ao serviço público.

Há uma questão estratégica de continuidade: os projetos não devem depender da permanência de pessoas específicas na instituição.

A abertura do código pode contribuir para:

- **Continuidade:** permitir que outros desenvolvedores assumam a manutenção.
- **Colaboração:** receber contribuições de outras equipes e instituições.
- **Visibilidade:** tornar as soluções conhecidas pela comunidade tecnológica.
- **Evolução:** acelerar correções, melhorias e novas funcionalidades.
- **Disseminação:** permitir que outros órgãos públicos utilizem e adaptem as soluções.

---

# De projetos pessoais a patrimônio institucional

## Uma proposta de organização no GitHub

Em vez de manter os repositórios vinculados exclusivamente a contas pessoais, podemos criar uma organização própria.

**Exemplo: exemplo-orgao**

```text
github.com/
    exemplo-orgao/
        rocket
        pleiades
        documentation
```

**O que muda na prática?**

- Os projetos passam a ter uma identidade organizacional.
- A administração dos repositórios pode ser compartilhada.
- Novos desenvolvedores podem receber permissões.
- A manutenção não depende de uma única conta pessoal.
- O histórico de desenvolvimento e as contribuições permanecem associados aos projetos.

A conta pessoal dos desenvolvedores continua existindo, mas deixa de ser o ponto central de propriedade e continuidade.

---

# Uma oportunidade para o Serviço Público

## Tecnologia desenvolvida no serviço público, com potencial de alcance global

A proposta é disponibilizar os projetos para a comunidade internacional, especialmente para órgãos públicos.

**Potenciais resultados:**

- Compartilhamento de tecnologia entre instituições públicas.
- Cooperação com universidades e centros de pesquisa.
- Desenvolvimento colaborativo de soluções de IA.
- Redução da duplicação de esforços tecnológicos.
- Maior capacidade de inovação no setor público.

A abertura do código deve ser acompanhada de definição de licenças, revisão de segurança, tratamento de informações sensíveis e validação institucional da titularidade e da autorização de publicação.

---

# O legado que queremos construir

## Mais do que desenvolver aplicações: criar capacidade institucional.

O Rocket e o Pleiades representam uma oportunidade de transformar iniciativas de desenvolvimento em soluções tecnológicas sustentáveis.

**Três objetivos estratégicos:**

1. **Construir:** desenvolver soluções úteis, abertas e tecnicamente consistentes.
2. **Compartilhar:** disponibilizar conhecimento e tecnologia para outras instituições.
3. **Perpetuar:** criar uma estrutura de governança que permita a continuidade dos projetos independentemente de seus autores originais.

**A tecnologia deve permanecer. A capacidade de evoluir também.**

