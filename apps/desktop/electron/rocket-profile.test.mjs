// Início limpo (spec rocket-independence, tarefa 3.4; requisitos 5.1 e 5.2).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveRocketPaths } from "@openwork/paths";
import { ensureRocketProfile, rocketProfileDirs } from "./rocket-profile.mjs";
import { prepareRocketAppEnv } from "./runtime.mjs";

function tree(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      out.push(path.relative(root, full));
      if (entry.isFile()) out.push(createHash("sha256").update(fs.readFileSync(full)).digest("hex"));
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out.sort();
}

function makeHome() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rocket-profile-")));
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  return { root, home };
}

test("perfil vazio: cria a estrutura das Pastas_do_Rocket sem tocar nas pastas legadas", async () => {
  const { root, home } = makeHome();
  try {
    const appData = path.join(home, "AppData", "Roaming");
    const legacy = [path.join(appData, "com.differentai.openwork"), path.join(appData, "openwork"), path.join(home, ".config", "opencode")];
    for (const dir of legacy) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "dado.json"), '{"legado":true}');
    }
    const before = legacy.map(tree);
    const paths = resolveRocketPaths({ platform: process.platform, identity: "rocket", homeDir: home, env: { APPDATA: appData, LOCALAPPDATA: path.join(home, "AppData", "Local") } });
    assert.ok(!fs.existsSync(paths.appRoot));

    await ensureRocketProfile(paths);

    for (const dir of rocketProfileDirs(paths)) {
      assert.ok(fs.statSync(dir).isDirectory(), dir);
      assert.ok(paths.isRocketOwned(dir), dir);
    }
    assert.deepEqual(tree(paths.appRoot).filter((entry) => /^[0-9a-f]{64}$/.test(entry)), [], "nenhum arquivo é criado");
    assert.deepEqual(legacy.map(tree), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("prepareRocketAppEnv prepara a estrutura vazia e é idempotente", async () => {
  const { root, home } = makeHome();
  try {
    const appRoot = path.join(root, "rocket-root");
    const env = {};
    const { paths } = await prepareRocketAppEnv(env, appRoot, { platform: process.platform, homeDir: home });
    const first = tree(appRoot);
    assert.ok(fs.statSync(paths.engine.managed).isDirectory());
    assert.ok(fs.statSync(paths.serverState).isDirectory());
    await prepareRocketAppEnv(env, appRoot, { platform: process.platform, homeDir: home });
    assert.deepEqual(tree(appRoot), first);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("falha ao criar pasta informa o caminho e não recua para pastas externas", async () => {
  const { root, home } = makeHome();
  try {
    const blocker = path.join(root, "arquivo");
    fs.writeFileSync(blocker, "x");
    const paths = resolveRocketPaths({ platform: process.platform, identity: "rocket", homeDir: home, appRoot: path.join(blocker, "Rocket"), env: {} });
    await assert.rejects(ensureRocketProfile(paths), (error) => {
      assert.equal(error.code, "rocket_profile_unavailable");
      assert.ok(error.message.includes(paths.appRoot) || error.message.includes(blocker));
      return true;
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
