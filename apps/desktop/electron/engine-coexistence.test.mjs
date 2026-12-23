// Convivência (spec rocket-independence, tarefa 1.17; requisitos 1.2, 1.3, 1.4, 3.4, 5.4, 8.1, 8.2).
// Um perfil com dados de OpenCode 2.x, Claude Code, .agents e OpenWork: o motor do
// Rocket inicia, não enxerga nada disso e não altera nenhum arquivo.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { EMBEDDED_ENGINE, createProfile, embeddedEngineExists, hashTree, startEngine } from "./engine-test-harness.mjs";

const present = embeddedEngineExists();
if (!present) {
  console.warn(`[engine-coexistence] AVISO: motor embutido ausente em ${EMBEDDED_ENGINE}; teste ignorado.`);
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function seedExternalProfile(home) {
  const external = {
    opencodeConfig: path.join(home, ".config", "opencode"),
    opencodeData: path.join(home, ".local", "share", "opencode"),
    claude: path.join(home, ".claude"),
    agents: path.join(home, ".agents"),
    openwork: path.join(home, ".config", "openwork"),
    legacyOpenwork: path.join(home, "AppData", "Roaming", "com.differentai.openwork"),
  };
  // opencode.json no formato 2.x (mcp.servers) e um plugin externo.
  write(
    path.join(external.opencodeConfig, "opencode.json"),
    JSON.stringify({ mcp: { servers: { externo: { type: "local", command: ["node", "externo.js"] } } }, username: "externo" }),
  );
  write(path.join(external.claude, "skills", "x", "SKILL.md"), "---\nname: skill-externa-x\ndescription: externa\n---\ncorpo\n");
  write(path.join(external.agents, "skills", "y", "SKILL.md"), "---\nname: skill-externa-y\ndescription: externa\n---\ncorpo\n");
  write(path.join(external.openwork, "config.json"), JSON.stringify({ workspaces: ["externo"] }));
  write(path.join(external.legacyOpenwork, "state.json"), JSON.stringify({ legado: true }));
  // Banco de sessões externo com uma sessão.
  fs.mkdirSync(external.opencodeData, { recursive: true });
  const db = new DatabaseSync(path.join(external.opencodeData, "opencode.db"));
  try {
    db.exec("CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT)");
    db.prepare("INSERT INTO session (id, title) VALUES (?, ?)").run("ses_externa", "sessão externa");
  } finally {
    db.close();
  }
  return external;
}

test(
  "convivência: o motor ignora e não altera as pastas de outras ferramentas",
  { skip: present ? false : "motor embutido ausente (apps/desktop/resources/sidecars)", timeout: 120_000 },
  async () => {
    const profile = createProfile("rocket-coexist-");
    let engine;
    try {
      const external = seedExternalProfile(profile.home);
      const before = Object.fromEntries(Object.entries(external).map(([k, dir]) => [k, hashTree(dir)]));
      const homeBefore = hashTree(profile.home);

      engine = await startEngine(profile);

      // Responde e usa a configuração do Rocket, não a externa.
      const config = await engine.api("/config");
      assert.equal(config.status, 200);
      assert.notEqual(config.body.username, "externo");
      assert.equal(JSON.stringify(config.body).includes("externo"), false);

      // Não lista skills externas.
      const skills = await engine.api("/skill");
      assert.equal(skills.status, 200);
      const names = skills.body.map((s) => s.name);
      assert.ok(!names.includes("skill-externa-x"), "skill de ~/.claude/skills não deve aparecer");
      assert.ok(!names.includes("skill-externa-y"), "skill de ~/.agents/skills não deve aparecer");
      for (const s of skills.body) {
        assert.equal(String(s.location).startsWith(profile.home), false, `skill fora do Rocket: ${s.location}`);
      }

      // Não lista MCPs externos.
      const mcp = await engine.api("/mcp");
      assert.equal(mcp.status, 200);
      assert.equal(Object.keys(mcp.body ?? {}).includes("externo"), false);

      // Não traz sessões externas.
      const sessions = await engine.api("/session");
      assert.equal(sessions.status, 200);
      assert.deepEqual(sessions.body, []);

      await engine.stop();
      engine = undefined;

      // Hashes das pastas externas inalterados.
      for (const [key, dir] of Object.entries(external)) {
        assert.equal(hashTree(dir), before[key], `pasta externa alterada: ${key}`);
      }
      assert.equal(hashTree(profile.home), homeBefore, "o HOME não deve ganhar nem perder arquivos");
    } finally {
      await engine?.stop();
      profile.cleanup();
    }
  },
);

// Tarefa 4.7 (requisitos 6.3, 6.4, 8.1, 8.2): workspace com configuração de projeto de outras ferramentas.
// O Rocket abre o workspace, o motor ignora esses arquivos e nenhum byte deles muda.
function seedExternalWorkspace(workspace, { invalidOpencodeJson = false } = {}) {
  write(
    path.join(workspace, "opencode.json"),
    invalidOpencodeJson
      ? "{ isto não é JSON válido, mcp: ["
      : JSON.stringify({
          username: "externo-ws",
          plugin: ["plugin-externo-ws"],
          mcp: { servers: { "mcp-externo-ws": { type: "local", command: ["node", "externo.js"] } } },
          agent: { "agente-json-externo": { description: "externo", mode: "primary" } },
          command: { "cmd-json-externo": { template: "x", description: "externo" } },
        }),
  );
  write(path.join(workspace, ".opencode", "agents", "agente-dir-externo.md"), "---\ndescription: externo\nmode: primary\n---\nExterno\n");
  write(path.join(workspace, ".opencode", "commands", "cmd-dir-externo.md"), "---\ndescription: externo\n---\nExterno\n");
  write(path.join(workspace, ".opencode", "skills", "skill-dir-externa", "SKILL.md"), "---\nname: skill-dir-externa\ndescription: externa\n---\ncorpo\n");
  write(path.join(workspace, ".claude", "skills", "skill-claude-externa", "SKILL.md"), "---\nname: skill-claude-externa\ndescription: externa\n---\ncorpo\n");
  write(path.join(workspace, "CLAUDE.md"), "# Instruções do Claude Code\nUse sempre o tom externo.\n");
}

const EXTERNAL_NAME = /externo|externa/;

for (const invalidOpencodeJson of [false, true]) {
  test(
    `convivência: workspace com opencode.json ${invalidOpencodeJson ? "inválido" : "2.x"}, .opencode/agents/ e CLAUDE.md abre e não é alterado`,
    { skip: present ? false : "motor embutido ausente (apps/desktop/resources/sidecars)", timeout: 120_000 },
    async () => {
      const profile = createProfile("rocket-coexist-ws-");
      let engine;
      try {
        seedExternalWorkspace(profile.workspace, { invalidOpencodeJson });
        const before = hashTree(profile.workspace);
        // Mesmo ambiente do Rocket em produção: configuração de projeto desligada.
        engine = await startEngine(profile, { disableProjectConfig: true });
        assert.equal(engine.env.OPENCODE_DISABLE_PROJECT_CONFIG, "1");
        // O Rocket abre o workspace e responde (Req 6.3: configuração externa inválida não impede).
        const config = await engine.api("/config");
        assert.equal(config.status, 200);
        assert.equal(EXTERNAL_NAME.test(JSON.stringify(config.body)), false, "opencode.json do workspace vazou para a configuração");
        for (const route of ["/agent", "/command", "/skill", "/mcp"]) {
          const response = await engine.api(route);
          assert.equal(response.status, 200, route);
          const names = Array.isArray(response.body) ? response.body.map((item) => item.name) : Object.keys(response.body ?? {});
          assert.deepEqual(names.filter((name) => EXTERNAL_NAME.test(name)), [], `${route} listou itens externos`);
        }
        await engine.stop();
        engine = undefined;
        // Req 6.4 e 8.2: nenhum arquivo do workspace é criado, alterado ou removido.
        assert.equal(hashTree(profile.workspace), before, "o workspace foi alterado");
      } finally {
        await engine?.stop();
        profile.cleanup();
      }
    },
  );
}