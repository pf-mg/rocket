// Diagnóstico de erro de configuração com o motor real (spec rocket-independence, tarefa 1.18;
// requisitos 7.1 a 7.3). Grava um opencode.json inválido na pasta do Rocket, inicia o motor
// embutido, confere que o texto propagado pelo servidor contém `Configuration is invalid at`
// e as linhas `↳`, e que as ações de abrir/restaurar funcionam com o motor subindo de novo.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createManagedOpencodeServer } from "../../server/src/managed-opencode.ts";
import { diagnoseEngineConfigError, registerEngineConfigIpc } from "./engine-config-error.mjs";
import {
  EMBEDDED_ENGINE,
  buildProfileEngineEnv,
  createProfile,
  embeddedEngineExists,
  engineGlobalConfigFile,
  originalEnv,
  startEngine,
} from "./engine-test-harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIST = path.resolve(here, "..", "..", "server", "dist");
const present = embeddedEngineExists();
if (!present) {
  console.warn(`[engine-config-error.integration] AVISO: motor embutido ausente em ${EMBEDDED_ENGINE}; testes ignorados.`);
}
const skip = present ? false : "motor embutido ausente (apps/desktop/resources/sidecars)";

const INVALID_CONFIG = '{ "autoupdate": 5, "mcp": { "servers": {} } }\n';

function writeInvalidConfig(profile) {
  const file = engineGlobalConfigFile(profile);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, INVALID_CONFIG);
  return file;
}

/** Mesmo caminho do servidor: `createManagedOpencodeServer` com o ambiente de `buildEngineEnv`. */
async function propagatedStartupError(profile) {
  try {
    const server = await createManagedOpencodeServer({
      bin: EMBEDDED_ENGINE,
      cwd: profile.workspace,
      env: buildProfileEngineEnv(profile),
      timeoutMs: 60_000,
    });
    await server.close();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  assert.fail("o motor não deveria iniciar com a configuração inválida");
}

function assertDiagnosis(diagnosis, file) {
  assert.ok(diagnosis, "diagnóstico esperado");
  assert.equal(path.normalize(diagnosis.file), path.normalize(file));
  assert.equal(diagnosis.owned, true);
  assert.ok(diagnosis.details.length >= 2, `trechos esperados, veio ${JSON.stringify(diagnosis.details)}`);
  assert.ok(diagnosis.details.some((line) => line.includes("autoupdate")));
  assert.ok(diagnosis.details.some((line) => line.includes("mcp.servers")));
}

test("motor real: o erro propagado pelo servidor traz o arquivo e as linhas ↳", { skip, timeout: 120_000 }, async () => {
  const profile = createProfile();
  try {
    const file = writeInvalidConfig(profile);
    const message = await propagatedStartupError(profile);
    assert.match(message, /^OpenCode server exited with code 1/);
    assert.match(message, /Configuration is invalid at /);
    assert.ok(message.includes("↳"), "a linha ↳ deve chegar sem corrupção de codificação");
    assertDiagnosis(diagnoseEngineConfigError(message, { userDataPath: profile.userData }), file);
  } finally {
    profile.cleanup();
  }
});

const EMBEDDED_PROBE = `
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const [dist, bin, userData, workspace, out] = process.argv.slice(2);
const { startEmbeddedServer } = await import(pathToFileURL(dist).href);
let result;
try {
  const handle = await startEmbeddedServer({
    host: "127.0.0.1", port: 0, corsOrigins: ["*"], approvalMode: "auto",
    configPath: userData + "/server.json", workspaces: [workspace],
    token: "t".repeat(24), hostToken: "h".repeat(24),
    manageOpencode: true, opencodeBin: bin, opencodeCwd: workspace,
  });
  await handle.stop();
  result = { started: true };
} catch (error) {
  result = { message: error instanceof Error ? error.message : String(error) };
}
fs.writeFileSync(out, JSON.stringify(result));
process.exit(0);
`;

test(
  "servidor embutido real (dist/embedded.js): startEmbeddedServer rejeita com a saída do motor",
  {
    skip:
      skip ||
      (fs.existsSync(path.join(SERVER_DIST, "embedded.js")) && fs.existsSync(path.join(SERVER_DIST, "engine-spawn-env.js"))
        ? false
        : "apps/server/dist ausente ou desatualizado (rode tsc em apps/server)"),
    timeout: 180_000,
  },
  async () => {
    const profile = createProfile();
    try {
      const file = writeInvalidConfig(profile);
      const probe = path.join(profile.root, "probe.mjs");
      const out = path.join(profile.root, "probe.json");
      fs.writeFileSync(probe, EMBEDDED_PROBE);
      const env = { ...originalEnv(profile), ROCKET_APP_ROOT: profile.userData };
      const child = spawn(
        process.execPath,
        [probe, path.join(SERVER_DIST, "embedded.js"), EMBEDDED_ENGINE, profile.userData, profile.workspace, out],
        { env, stdio: "ignore", windowsHide: true },
      );
      await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", resolve);
      });
      const result = JSON.parse(fs.readFileSync(out, "utf8"));
      assert.equal(result.started, undefined, "o servidor não deveria subir");
      assert.match(result.message, /Configuration is invalid at /);
      assert.ok(result.message.includes("↳"));
      assertDiagnosis(diagnoseEngineConfigError(result.message, { userDataPath: profile.userData }), file);
    } finally {
      profile.cleanup();
    }
  },
);

function fakeIpc() {
  const handlers = new Map();
  const opened = [];
  return {
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    shell: {
      openPath: async (target) => {
        opened.push(target);
        return "";
      },
    },
    opened,
    invoke: (channel, output) => handlers.get(`openwork:engineConfig:${channel}`)({}, output),
  };
}

test("IPC com motor real: restaurar faz o motor subir de novo e guarda cópia do arquivo", { skip, timeout: 180_000 }, async () => {
  const profile = createProfile();
  let engine;
  try {
    const file = writeInvalidConfig(profile);
    const message = await propagatedStartupError(profile);
    const ipc = fakeIpc();
    registerEngineConfigIpc({ ipcMain: ipc.ipcMain, shell: ipc.shell, getUserDataPath: () => profile.userData });

    assertDiagnosis(await ipc.invoke("diagnose", message), file);

    // "Abrir arquivo": só para arquivo do Rocket.
    assert.deepEqual(await ipc.invoke("open", message), { ok: true });
    assert.deepEqual(ipc.opened.map(path.normalize), [path.normalize(file)]);

    // Arquivo fora das pastas do Rocket: nada é aberto nem restaurado.
    const external = path.join(profile.home, ".config", "opencode", "opencode.json");
    fs.mkdirSync(path.dirname(external), { recursive: true });
    fs.writeFileSync(external, INVALID_CONFIG);
    const externalMessage = `Error: Configuration is invalid at ${external}\n↳ Expected boolean, got 5 autoupdate\n`;
    assert.equal((await ipc.invoke("diagnose", externalMessage)).owned, false);
    assert.equal((await ipc.invoke("open", externalMessage)).ok, false);
    assert.equal((await ipc.invoke("restore", externalMessage)).ok, false);
    assert.equal(fs.readFileSync(external, "utf8"), INVALID_CONFIG);
    assert.equal(ipc.opened.length, 1);

    // Restaurar: cópia .bak-* com o conteúdo antigo e padrão novo.
    const restored = await ipc.invoke("restore", message);
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.equal(fs.readFileSync(restored.backup, "utf8"), INVALID_CONFIG);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { $schema: "https://opencode.ai/config.json" });

    // O motor real sobe com a configuração restaurada.
    engine = await startEngine(profile);
    const health = await engine.api("/global/health");
    assert.equal(health.status, 200);
  } finally {
    await engine?.stop();
    profile.cleanup();
  }
});
