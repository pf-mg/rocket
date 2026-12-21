// Contrato do motor (spec rocket-independence, tarefa 1.17; requisitos 1.2, 1.3, 1.4, 8.1).
// Inicia o motor embutido real com `buildEngineEnv` num perfil temporário e confere
// que ele reconhece as variáveis de isolamento.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { EMBEDDED_ENGINE, createProfile, embeddedEngineExists, startEngine } from "./engine-test-harness.mjs";

const present = embeddedEngineExists();
if (!present) {
  console.warn(`[engine-contract] AVISO: motor embutido ausente em ${EMBEDDED_ENGINE}; teste de contrato ignorado.`);
}

test(
  "contrato: o motor embutido reconhece as variáveis de buildEngineEnv",
  { skip: present ? false : "motor embutido ausente (apps/desktop/resources/sidecars)", timeout: 120_000 },
  async () => {
    const profile = createProfile();
    let engine;
    try {
      engine = await startEngine(profile, { runtimeConfig: { username: "rocket-contract" } });
      const { paths } = profile;

      // OPENCODE_CONFIG: o arquivo do Rocket é carregado.
      const config = await engine.api("/config");
      assert.equal(config.status, 200);
      assert.equal(config.body.username, "rocket-contract");

      // XDG_CONFIG_HOME e XDG_STATE_HOME: o motor informa as pastas do Rocket.
      const reported = await engine.api("/path");
      assert.equal(reported.status, 200);
      assert.equal(path.normalize(reported.body.config), path.join(paths.engine.config, "opencode"));
      assert.equal(path.normalize(reported.body.state), path.join(paths.engine.state, "opencode"));

      // XDG_DATA_HOME e XDG_CACHE_HOME: log e cache ficam nas pastas do Rocket.
      assert.ok(fs.existsSync(path.join(paths.engine.data, "opencode", "log")));
      assert.ok(fs.existsSync(path.join(paths.engine.cache, "opencode")));

      // OPENCODE_DB: o banco é o do Rocket, e o OPENCODE_DB herdado é descartado.
      const created = await engine.api("/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(created.status, 200);
      assert.ok(fs.existsSync(paths.engine.db), "banco do Rocket deve existir");
      assert.equal(fs.existsSync(path.join(profile.home, "external.db")), false);

      // Nenhuma pasta de outras ferramentas foi criada no HOME.
      assert.deepEqual(fs.readdirSync(profile.home), []);
    } finally {
      await engine?.stop();
      profile.cleanup();
    }
  },
);
