// Apoio dos testes de contrato e de convivência (spec rocket-independence, 1.17).
// Inicia o motor embutido real com o ambiente de `buildEngineEnv` num perfil temporário.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveRocketPaths } from "@openwork/paths";
import { buildEngineEnv } from "../../server/src/engine-env.ts";
import { ensureEngineDependencyMarkers } from "../../server/src/engine-dependency-markers.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const EMBEDDED_ENGINE = path.resolve(
  here,
  "..",
  "resources",
  "sidecars",
  process.platform === "win32" ? "opencode.exe" : "opencode",
);

export function embeddedEngineExists() {
  return fs.existsSync(EMBEDDED_ENGINE);
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Perfil temporário: HOME falso, userData do Rocket e um workspace vazio. */
export function createProfile(prefix = "rocket-engine-") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  const home = path.join(root, "home dir");
  const userData = path.join(root, "userData");
  const workspace = path.join(root, "workspace");
  for (const dir of [home, userData, workspace]) fs.mkdirSync(dir, { recursive: true });
  const platform = process.platform;
  const paths = resolveRocketPaths({ platform, identity: "rocket", homeDir: home, appRoot: userData, env: {} });
  for (const dir of Object.values({ ...paths.engine, db: path.dirname(paths.engine.db) })) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return {
    root,
    home,
    userData,
    workspace,
    paths,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Ambiente mínimo do usuário apontando para o HOME falso. */
export function originalEnv(profile) {
  const env = {
    HOME: profile.home,
    USERPROFILE: profile.home,
    PATH: process.env.PATH ?? "",
    APPDATA: path.join(profile.home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(profile.home, "AppData", "Local"),
    TEMP: process.env.TEMP ?? os.tmpdir(),
    TMP: process.env.TMP ?? os.tmpdir(),
    SystemRoot: process.env.SystemRoot ?? "",
    // O motor não deve herdar nada disto.
    OPENCODE_DB: path.join(profile.home, "external.db"),
    OPENCODE_CONFIG_DIR: path.join(profile.home, ".config", "opencode"),
  };
  for (const key of Object.keys(env)) if (!env[key]) delete env[key];
  return env;
}

/** Ambiente do motor (`buildEngineEnv`) para o perfil, com o arquivo de runtime gravado. */
export function buildProfileEngineEnv(profile, { runtimeConfig = {}, disableProjectConfig = false } = {}) {
  const runtimeConfigPath = path.join(profile.paths.engine.managed, "..", "rocket-runtime.json");
  fs.writeFileSync(runtimeConfigPath, JSON.stringify(runtimeConfig));
  // Mesmos passos de buildEngineSpawnEnv (que o Node não carrega por causa dos imports .js).
  ensureEngineDependencyMarkers(profile.paths);
  return buildEngineEnv({
    original: originalEnv(profile),
    paths: profile.paths,
    platform: process.platform,
    disableProjectConfig,
    runtimeConfigPath,
  });
}

/** Arquivo global de configuração do motor (`XDG_CONFIG_HOME/opencode/opencode.json`). */
export function engineGlobalConfigFile(profile) {
  return path.join(profile.paths.engine.config, "opencode", "opencode.json");
}

/** Inicia o motor e espera `/global/health`. */
export async function startEngine(
  profile,
  { runtimeConfig = {}, disableProjectConfig = false, extraEnv = {}, healthTimeoutMs = 60_000 } = {},
) {
  const env = { ...buildProfileEngineEnv(profile, { runtimeConfig, disableProjectConfig }), ...extraEnv };
  const port = await freePort();
  const child = spawn(
    EMBEDDED_ENGINE,
    ["serve", "--hostname", "127.0.0.1", "--port", String(port), "--print-logs"],
    { cwd: profile.workspace, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  let exited = false;
  child.once("exit", () => (exited = true));
  const base = `http://127.0.0.1:${port}`;
  const api = async (route, init, directory = profile.workspace) => {
    // loopback-fetch: motor de teste em 127.0.0.1
    const response = await fetch(`${base}${route}`, {
      ...init,
      headers: { "x-opencode-directory": encodeURIComponent(directory), ...(init?.headers ?? {}) },
    });
    const text = await response.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: response.status, body };
  };
  const stop = async () => {
    if (!exited) {
      child.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  };
  const deadline = Date.now() + healthTimeoutMs;
  for (;;) {
    if (exited) throw new Error(`motor terminou antes de ficar pronto:\n${output}`);
    try {
      const health = await api("/global/health", { signal: AbortSignal.timeout(10_000) });
      if (health.status === 200) break;
    } catch {}
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`motor não respondeu em 60 s:\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return { env, port, api, stop, output: () => output };
}

/** Hash de todos os arquivos (caminho relativo, tamanho e conteúdo) de uma árvore. */
export function hashTree(root) {
  const hash = createHash("sha256");
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full);
      if (entry.isDirectory()) {
        hash.update(`d:${rel}\n`);
        walk(full);
      } else {
        hash.update(`f:${rel}:${fs.statSync(full).size}\n`);
        hash.update(fs.readFileSync(full));
      }
    }
  };
  if (fs.existsSync(root)) walk(root);
  return hash.digest("hex");
}
