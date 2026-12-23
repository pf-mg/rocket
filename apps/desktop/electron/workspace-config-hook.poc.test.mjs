// Prova de conceito (spec rocket-independence, 4.1; requisito 6.2): o gancho `config` do motor 1.18.18
// registra agentes, comandos e skills de `<workspace>/.rocket/` por diretório de instância, com um único
// motor compartilhado e `OPENCODE_DISABLE_PROJECT_CONFIG=1`.
//
// No código do motor 1.18.18, `Plugin.state` é um estado por instância (uma por diretório, criada pelo
// header `x-opencode-directory`). Ele recebe a instância `W` e chama cada plugin com
// `{ client, project, worktree, directory: W.directory, ... }`. Depois de carregar os plugins, chama
// `hook.config(cfg)` com o objeto de configuração da própria instância (`Config.get()`), que o gancho
// altera no lugar. Com a flag, `Config.state` pula `opencode.json(c)` do projeto, e as pastas `.opencode`
// do projeto saem da lista de diretórios de configuração.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { EMBEDDED_ENGINE, createProfile, embeddedEngineExists, startEngine } from "./engine-test-harness.mjs";

const present = embeddedEngineExists();
if (!present) {
  console.warn(`[workspace-config-hook] AVISO: motor embutido ausente em ${EMBEDDED_ENGINE}; prova ignorada.`);
}

// Plugin mínimo: o gancho `config` roda por instância e recebe o diretório no `input` do plugin.
const PLUGIN_SOURCE = `
import fs from "node:fs";
import path from "node:path";
const readJsonDir = (dir) => {
  if (!fs.existsSync(dir)) return {};
  const out = {};
  for (const file of fs.readdirSync(dir)) {
    if (file.endsWith(".json")) out[path.basename(file, ".json")] = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  }
  return out;
};
export const RocketWorkspaceConfigPoc = async (input) => {
  const root = path.join(input.directory, ".rocket");
  return {
    config: async (config) => {
      config.agent = { ...(config.agent ?? {}), ...readJsonDir(path.join(root, "agents")) };
      config.command = { ...(config.command ?? {}), ...readJsonDir(path.join(root, "commands")) };
      const skills = path.join(root, "skills");
      if (fs.existsSync(skills)) {
        config.skills = { ...(config.skills ?? {}), paths: [...(config.skills?.paths ?? []), skills] };
      }
    },
  };
};
`;

function writeWorkspace(dir, tag) {
  const rocket = path.join(dir, ".rocket");
  fs.mkdirSync(path.join(rocket, "agents"), { recursive: true });
  fs.mkdirSync(path.join(rocket, "commands"), { recursive: true });
  fs.mkdirSync(path.join(rocket, "skills", `skill-${tag}`), { recursive: true });
  fs.writeFileSync(
    path.join(rocket, "agents", `agent-${tag}.json`),
    JSON.stringify({ description: `agente ${tag}`, mode: "primary", prompt: `Você é ${tag}.` }),
  );
  fs.writeFileSync(
    path.join(rocket, "commands", `cmd-${tag}.json`),
    JSON.stringify({ description: `comando ${tag}`, template: `faça ${tag}` }),
  );
  fs.writeFileSync(
    path.join(rocket, "skills", `skill-${tag}`, "SKILL.md"),
    `---\nname: skill-${tag}\ndescription: skill ${tag}\n---\nConteúdo ${tag}\n`,
  );
  // Configuração externa que o motor deve ignorar (OPENCODE_DISABLE_PROJECT_CONFIG=1).
  fs.mkdirSync(path.join(dir, ".opencode", "agents"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".opencode", "agents", `externo-${tag}.md`), `---\ndescription: externo ${tag}\nmode: primary\n---\nExterno\n`);
  fs.mkdirSync(path.join(dir, ".opencode", "commands"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".opencode", "commands", `externo-${tag}.md`), `---\ndescription: externo ${tag}\n---\nExterno\n`);
  fs.mkdirSync(path.join(dir, ".opencode", "skills", `externa-${tag}`), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ".opencode", "skills", `externa-${tag}`, "SKILL.md"),
    `---\nname: externa-${tag}\ndescription: externa ${tag}\n---\nExterna\n`,
  );
  fs.writeFileSync(
    path.join(dir, "opencode.json"),
    JSON.stringify({
      agent: { [`json-${tag}`]: { description: `json ${tag}`, mode: "primary" } },
      command: { [`json-${tag}`]: { template: "x", description: `json ${tag}` } },
    }),
  );
}

const names = (body) => (Array.isArray(body) ? body.map((item) => item.name) : Object.keys(body ?? {}));

test(
  "prova: o gancho config registra agente, comando e skill por workspace com um motor compartilhado",
  { skip: present ? false : "motor embutido ausente (apps/desktop/resources/sidecars)", timeout: 180_000 },
  async () => {
    const profile = createProfile();
    let engine;
    try {
      const pluginFile = path.join(profile.root, "rocket-workspace-config-poc.mjs");
      fs.writeFileSync(pluginFile, PLUGIN_SOURCE);
      const wsA = profile.workspace;
      const wsB = path.join(profile.root, "workspace-b");
      fs.mkdirSync(wsB, { recursive: true });
      writeWorkspace(wsA, "a");
      writeWorkspace(wsB, "b");
      // Com plugins na lista, o motor espera `Npm.install` de `@opencode-ai/plugin` na pasta de configuração
      // (`Config.waitForDependencies`). Ele pula a instalação quando `node_modules` existe e o
      // `package-lock.json` já lista as dependências; o plugin da prova só usa módulos nativos.
      const engineConfigDir = path.join(profile.paths.engine.config, "opencode");
      fs.mkdirSync(path.join(engineConfigDir, "node_modules"), { recursive: true });
      const deps = { "@opencode-ai/plugin": "*" };
      fs.writeFileSync(path.join(engineConfigDir, "package.json"), JSON.stringify({ dependencies: deps }));
      fs.writeFileSync(path.join(engineConfigDir, "package-lock.json"), JSON.stringify({ packages: { "": { dependencies: deps } } }));

      engine = await startEngine(profile, {
        runtimeConfig: { plugin: [pathToFileURL(pluginFile).href] },
        disableProjectConfig: true,
      });
      assert.equal(engine.env.OPENCODE_DISABLE_PROJECT_CONFIG, "1");

      for (const [dir, tag, other] of [
        [wsA, "a", "b"],
        [wsB, "b", "a"],
      ]) {
        const get = async (route) => {
          try {
            return names((await engine.api(route, { signal: AbortSignal.timeout(45_000) }, dir)).body);
          } catch (error) {
            throw new Error(`${route} (${tag}) sem resposta: ${error.message}\n${engine.output().slice(-4000)}`);
          }
        };
        const agents = await get("/agent");
        const commands = await get("/command");
        const skills = await get("/skill");

        // (a) cada workspace vê só os seus itens.
        assert.ok(agents.includes(`agent-${tag}`), `agente de ${tag}: ${agents}`);
        assert.ok(commands.includes(`cmd-${tag}`), `comando de ${tag}: ${commands}`);
        assert.ok(skills.includes(`skill-${tag}`), `skill de ${tag}: ${skills}`);
        assert.ok(!agents.includes(`agent-${other}`), `agente de ${other} vazou para ${tag}`);
        assert.ok(!commands.includes(`cmd-${other}`), `comando de ${other} vazou para ${tag}`);
        assert.ok(!skills.includes(`skill-${other}`), `skill de ${other} vazou para ${tag}`);

        // (b) `.opencode/` e `opencode.json` do workspace são ignorados.
        for (const list of [agents, commands, skills]) {
          assert.ok(!list.some((n) => n.startsWith("externo-") || n.startsWith("externa-") || n.startsWith("json-")), `config externa carregada: ${list}`);
        }
      }
    } finally {
      await engine?.stop();
      profile.cleanup();
    }
  },
);
