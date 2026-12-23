// Integração com o motor real (spec rocket-independence, 4.3; requisitos 6.2 e 6.3).
// Dois workspaces com itens em `.rocket/` e em `.opencode/`/`opencode.json`: com a configuração de projeto
// desligada e o plugin `rocket-workspace-config`, o motor só vê os itens de `.rocket/` de cada workspace.
// Também mede o tempo até o motor responder sem rede, com o plugin carregado por caminho (como no pacote).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EMBEDDED_ENGINE, createProfile, embeddedEngineExists, startEngine } from "./engine-test-harness.mjs";

const present = embeddedEngineExists();
if (!present) {
  console.warn(`[workspace-config] AVISO: motor embutido ausente em ${EMBEDDED_ENGINE}; teste ignorado.`);
}

const here = path.dirname(fileURLToPath(import.meta.url));
// Em desenvolvimento o motor carrega o plugin `.ts` por caminho, como `openworkPluginPath` devolve.
// ROCKET_TEST_WORKSPACE_CONFIG_PLUGIN aponta para o `.js` compilado do pacote, quando se quer testá-lo.
const PLUGIN_FILE = process.env.ROCKET_TEST_WORKSPACE_CONFIG_PLUGIN || path.resolve(here, "..", "..", "server", "src", "opencode-plugins", "rocket-workspace-config.ts");
// Proxy inválido: simula a máquina sem rede no primeiro início.
const NO_NETWORK = {
  HTTP_PROXY: "http://127.0.0.1:9",
  HTTPS_PROXY: "http://127.0.0.1:9",
  http_proxy: "http://127.0.0.1:9",
  https_proxy: "http://127.0.0.1:9",
  NO_PROXY: "127.0.0.1,localhost",
};
const RESPONSE_BUDGET_MS = 20_000;

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function writeWorkspace(dir, tag) {
  const rocket = path.join(dir, ".rocket");
  write(path.join(rocket, "agents", `agent-${tag}.md`), `---\ndescription: agente ${tag}\nmode: primary\n---\nVocê é ${tag}.\n`);
  write(path.join(rocket, "commands", `cmd-${tag}.md`), `---\ndescription: comando ${tag}\n---\nfaça ${tag}\n`);
  write(path.join(rocket, "skills", `skill-${tag}`, "SKILL.md"), `---\nname: skill-${tag}\ndescription: skill ${tag}\n---\nConteúdo ${tag}\n`);
  // Configuração externa que o motor não pode carregar.
  write(path.join(dir, ".opencode", "agents", `externo-${tag}.md`), `---\ndescription: externo ${tag}\nmode: primary\n---\nExterno\n`);
  write(path.join(dir, ".opencode", "commands", `externo-${tag}.md`), `---\ndescription: externo ${tag}\n---\nExterno\n`);
  write(path.join(dir, ".opencode", "skills", `externa-${tag}`, "SKILL.md"), `---\nname: externa-${tag}\ndescription: externa ${tag}\n---\nExterna\n`);
  write(
    path.join(dir, "opencode.json"),
    JSON.stringify({
      agent: { [`json-${tag}`]: { description: `json ${tag}`, mode: "primary" } },
      command: { [`json-${tag}`]: { template: "x", description: `json ${tag}` } },
    }),
  );
}

const names = (body) => (Array.isArray(body) ? body.map((item) => item.name) : Object.keys(body ?? {}));

async function assertWorkspacesIsolated(engine, workspaces) {
  for (const [dir, tag, other] of workspaces) {
    const get = async (route) => {
      const started = Date.now();
      const response = await engine.api(route, { signal: AbortSignal.timeout(45_000) }, dir);
      assert.equal(response.status, 200, `${route} (${tag}): ${JSON.stringify(response.body).slice(0, 300)}`);
      return { list: names(response.body), ms: Date.now() - started };
    };
    const agents = await get("/agent");
    const commands = await get("/command");
    const skills = await get("/skill");
    assert.ok(agents.ms < RESPONSE_BUDGET_MS, `/agent demorou ${agents.ms} ms sem rede`);

    assert.ok(agents.list.includes(`agent-${tag}`), `agente de ${tag}: ${agents.list}`);
    assert.ok(commands.list.includes(`cmd-${tag}`), `comando de ${tag}: ${commands.list}`);
    assert.ok(skills.list.includes(`skill-${tag}`), `skill de ${tag}: ${skills.list}`);
    assert.ok(!agents.list.includes(`agent-${other}`), `agente de ${other} vazou para ${tag}`);
    assert.ok(!commands.list.includes(`cmd-${other}`), `comando de ${other} vazou para ${tag}`);
    assert.ok(!skills.list.includes(`skill-${other}`), `skill de ${other} vazou para ${tag}`);

    const agent = (await engine.api("/agent", {}, dir)).body.find((item) => item.name === `agent-${tag}`);
    assert.equal(agent.mode, "primary");
    assert.match(agent.prompt ?? "", new RegExp(`Você é ${tag}`));
    const command = (await engine.api("/command", {}, dir)).body.find((item) => item.name === `cmd-${tag}`);
    assert.match(String(command.template), new RegExp(`faça ${tag}`));

    for (const { list } of [agents, commands, skills]) {
      assert.ok(
        !list.some((name) => name.startsWith("externo-") || name.startsWith("externa-") || name.startsWith("json-")),
        `configuração externa carregada: ${list}`,
      );
    }
  }
}

test(
  "o motor só vê os itens de .rocket/ de cada workspace, sem rede e sem travar no primeiro início",
  { skip: present ? false : "motor embutido ausente (apps/desktop/resources/sidecars)", timeout: 240_000 },
  async () => {
    const profile = createProfile();
    let engine;
    try {
      const wsA = profile.workspace;
      const wsB = path.join(profile.root, "workspace-b");
      fs.mkdirSync(wsB, { recursive: true });
      writeWorkspace(wsA, "a");
      writeWorkspace(wsB, "b");
      const workspaces = [
        [wsA, "a", "b"],
        [wsB, "b", "a"],
      ];
      const options = {
        runtimeConfig: { plugin: [PLUGIN_FILE] },
        disableProjectConfig: true,
        extraEnv: NO_NETWORK,
        healthTimeoutMs: 60_000,
      };

      // Primeiro início do perfil: nada preparado além do que o Rocket cria ao iniciar o motor.
      engine = await startEngine(profile, options);
      assert.equal(engine.env.OPENCODE_DISABLE_PROJECT_CONFIG, "1");
      await assertWorkspacesIsolated(engine, workspaces);
      await engine.stop();

      // Segundo início do mesmo perfil: o motor não pode regravar os marcadores e voltar a esperar o npm.
      engine = await startEngine(profile, options);
      await assertWorkspacesIsolated(engine, workspaces);
    } finally {
      await engine?.stop();
      profile.cleanup();
    }
  },
);
