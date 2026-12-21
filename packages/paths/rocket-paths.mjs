import path from "node:path";

// Resolvedor único dos caminhos do Rocket (design: seção RocketPaths).
// Etapa 1 e 2: só `identity: "current"`, com appRoot = userData atual do Electron.
// `identity: "rocket"` entra na etapa 3.

/**
 * Nome da pasta de dados do Rocket dentro da pasta de dados de aplicativo do
 * usuário. Ponto único de mudança: nas etapas 1 e 2 é o nome do `userData`
 * atual do Electron (identificador da aplicação); a tarefa 3.1 troca por `Rocket`.
 */
export const ROCKET_APP_DATA_DIR_NAME = "com.differentai.openwork";

/** Nome do arquivo de bootstrap do desktop, dentro de `rocketConfig`. */
export const DESKTOP_BOOTSTRAP_FILENAME = "desktop-bootstrap.json";

function pathApi(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

function envValue(env, key) {
  const value = env?.[key];
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Raiz padrão do Rocket quando o desktop não informa `ROCKET_APP_ROOT`: a
 * pasta de dados de aplicativo do usuário em cada plataforma (a mesma base que
 * o Electron usa para o `userData`), com `ROCKET_APP_DATA_DIR_NAME`.
 * Nunca consulta pastas do OpenWork ou do OpenCode.
 */
export function rocketDefaultAppRoot({ platform, env = {}, homeDir }) {
  const api = pathApi(platform);
  const home = requireAbsolute(api, homeDir, "homeDir");
  let base;
  if (platform === "win32") {
    const appData = envValue(env, "APPDATA");
    base = appData && api.isAbsolute(appData) ? appData : api.join(home, "AppData", "Roaming");
  } else if (platform === "darwin") {
    base = api.join(home, "Library", "Application Support");
  } else {
    const xdg = envValue(env, "XDG_CONFIG_HOME");
    base = xdg && api.isAbsolute(xdg) ? xdg : api.join(home, ".config");
  }
  return api.resolve(api.join(base, ROCKET_APP_DATA_DIR_NAME));
}

function requireAbsolute(api, value, label) {
  if (typeof value !== "string" || !value.trim() || !api.isAbsolute(value.trim())) {
    throw new TypeError(`resolveRocketPaths: ${label} deve ser um caminho absoluto`);
  }
  return api.resolve(value.trim());
}

/**
 * Forma comparável de um caminho: absoluto, normalizado, sem separador final,
 * e em minúsculas no Windows. Devolve null para caminho vazio ou relativo.
 */
function comparableKey(api, platform, value) {
  if (typeof value !== "string") return null;
  const raw = platform === "win32" ? value.trim().replace(/\//g, "\\") : value.trim();
  if (!raw || !api.isAbsolute(raw)) return null;
  const resolved = api.resolve(raw);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isSameOrInside(api, key, rootKey) {
  if (key === rootKey) return true;
  const prefix = rootKey.endsWith(api.sep) ? rootKey : rootKey + api.sep;
  return key.startsWith(prefix);
}

function buildExternalRoots({ api, platform, env, homeDir }) {
  const home = (...parts) => api.join(homeDir, ...parts);
  const roots = [
    home(".config", "opencode"),
    home(".local", "share", "opencode"),
    home(".cache", "opencode"),
    home(".local", "state", "opencode"),
    home(".opencode"),
    home(".config", "openwork"),
    home(".openwork"),
    home(".claude"),
    home(".agents"),
  ];

  // Valores originais de XDG_*, quando o usuário os define.
  for (const [key, name] of [
    ["XDG_CONFIG_HOME", "opencode"],
    ["XDG_DATA_HOME", "opencode"],
    ["XDG_CACHE_HOME", "opencode"],
    ["XDG_STATE_HOME", "opencode"],
    ["XDG_CONFIG_HOME", "openwork"],
  ]) {
    const base = envValue(env, key);
    if (base && api.isAbsolute(base)) roots.push(api.join(base, name));
  }

  if (platform === "win32") {
    const appData = envValue(env, "APPDATA") || home("AppData", "Roaming");
    const programData = envValue(env, "ProgramData") || envValue(env, "PROGRAMDATA") || "C:\\ProgramData";
    roots.push(
      api.join(appData, "com.differentai.openwork"),
      api.join(appData, "openwork"),
      api.join(appData, "ai.opencode.desktop"),
      api.join(programData, "opencode"),
    );
  } else if (platform === "darwin") {
    const support = home("Library", "Application Support");
    roots.push(
      api.join(support, "com.differentai.openwork"),
      api.join(support, "openwork"),
      api.join(support, "ai.opencode.desktop"),
      api.join(support, "opencode"),
      "/Library/Application Support/opencode",
    );
  } else {
    roots.push("/etc/opencode");
  }
  return roots;
}

/**
 * @param {import("./index").RocketPathInput} input
 * @returns {import("./index").RocketPaths}
 */
export function resolveRocketPaths(input) {
  const { platform, env = {}, identity } = input ?? {};
  if (platform !== "win32" && platform !== "darwin" && platform !== "linux") {
    throw new TypeError(`resolveRocketPaths: plataforma não suportada: ${String(platform)}`);
  }
  if (identity !== "current") {
    throw new Error(`resolveRocketPaths: identity "${String(identity)}" ainda não é suportada (etapa 3)`);
  }
  const api = pathApi(platform);
  const homeDir = requireAbsolute(api, input.homeDir, "homeDir");
  const appRoot = requireAbsolute(api, input.currentUserData, "currentUserData");
  const cacheRoot = api.join(appRoot, "cache");
  const engineRoot = api.join(appRoot, "engine");
  const rocketConfig = api.join(appRoot, "config");

  const engine = Object.freeze({
    config: api.join(engineRoot, "config"),
    data: api.join(engineRoot, "data"),
    state: api.join(engineRoot, "state"),
    cache: api.join(cacheRoot, "engine"),
    db: api.join(engineRoot, "opencode.db"),
    managed: api.join(engineRoot, "managed"),
  });

  // O sentinela do reset precisa sobreviver ao apagar do appRoot, então mora numa
  // pasta irmã (`<appRoot>-reset-pending`), fora do appRoot e do cacheRoot.
  const resetSentinelDir = `${appRoot}-reset-pending`;
  const ownedKeys = [appRoot, cacheRoot, resetSentinelDir].map((root) => comparableKey(api, platform, root));

  function isRocketOwned(value) {
    const key = comparableKey(api, platform, value);
    if (key === null) return false;
    return ownedKeys.some((root) => isSameOrInside(api, key, root));
  }

  function externalRoots() {
    // Em `current`, appRoot costuma ser uma Pasta_Legada (ex.: com.differentai.openwork).
    // O que está dentro das raízes do Rocket é do Rocket, então não conta como externo.
    return buildExternalRoots({ api, platform, env, homeDir })
      .filter((root) => {
        const key = comparableKey(api, platform, root);
        return key !== null && !ownedKeys.some((owned) => isSameOrInside(api, key, owned));
      })
      .filter((root, index, all) => all.indexOf(root) === index);
  }

  function workspace(root) {
    const base = requireAbsolute(api, root, "workspace root");
    const dir = api.join(base, ".rocket");
    return {
      dir,
      skills: api.join(dir, "skills"),
      commands: api.join(dir, "commands"),
      agents: api.join(dir, "agents"),
      audit: api.join(dir, "audit"),
      autonomy: api.join(dir, "autonomous-executions"),
      config: api.join(dir, "config.json"),
    };
  }

  return {
    appRoot,
    cacheRoot,
    electronUserData: appRoot,
    serverState: api.join(appRoot, "server"),
    rocketConfig,
    desktopBootstrap: api.join(rocketConfig, DESKTOP_BOOTSTRAP_FILENAME),
    resetSentinelDir,
    engine,
    workspace,
    isRocketOwned,
    externalRoots,
  };
}
