import path from "node:path";

// Resolvedor único dos caminhos do Rocket (design: seção RocketPaths).
// Só existe `identity: "rocket"`: usa as raízes próprias do Rocket; `appRoot`
// explícito (perfil de desenvolvimento, testes) substitui a raiz padrão.

/**
 * Nome da pasta de dados do Rocket dentro da pasta de dados de aplicativo do
 * usuário (Windows e macOS). No Linux a pasta é o mesmo nome em minúsculas.
 */
export const ROCKET_APP_DATA_DIR_NAME = "Rocket";

/** Nome do arquivo de bootstrap do desktop, dentro de `rocketConfig`. */
export const DESKTOP_BOOTSTRAP_FILENAME = "desktop-bootstrap.json";

/** Nome da pasta do Rocket dentro de cada workspace. */
export const ROCKET_WORKSPACE_DIR_NAME = ".rocket";
function workspaceLayout(api, base) {
  const dir = api.join(base, ROCKET_WORKSPACE_DIR_NAME);
  return {
    dir,
    skills: api.join(dir, "skills"),
    commands: api.join(dir, "commands"),
    agents: api.join(dir, "agents"),
    plugins: api.join(dir, "plugins"),
    tools: api.join(dir, "tools"),
    templates: api.join(dir, "templates"),
    templateDrafts: api.join(dir, "template-drafts"),
    skillMemory: api.join(dir, "skill-memory"),
    inbox: api.join(dir, "inbox"),
    outbox: api.join(dir, "outbox"),
    audit: api.join(dir, "audit"),
    autonomy: api.join(dir, "autonomous-executions"),
    config: api.join(dir, "config.json"),
  };
}
/** Layout de `<workspace>/.rocket/` para o sistema de arquivos do processo atual. */
export function rocketWorkspacePaths(root) {
  if (typeof root !== "string" || !root.trim() || !path.isAbsolute(root.trim())) {
    throw new TypeError("rocketWorkspacePaths: root deve ser um caminho absoluto");
  }
  return workspaceLayout(path, path.resolve(root.trim()));
}
function pathApi(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

function envValue(env, key) {
  const value = env?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function absoluteEnv(api, env, key) {
  const value = envValue(env, key);
  return value && api.isAbsolute(value) ? value : "";
}

/**
 * Raízes padrão do Rocket por plataforma (design: "Raízes do Rocket").
 * No Linux usa os `XDG_*` originais do usuário. Nunca consulta pastas do
 * OpenWork ou do OpenCode.
 */
function rocketDefaultRoots({ platform, env = {}, homeDir }) {
  const api = pathApi(platform);
  const home = requireAbsolute(api, homeDir, "homeDir");
  if (platform === "win32") {
    const appData = absoluteEnv(api, env, "APPDATA") || api.join(home, "AppData", "Roaming");
    const localAppData = absoluteEnv(api, env, "LOCALAPPDATA") || api.join(home, "AppData", "Local");
    return {
      appRoot: api.resolve(api.join(appData, ROCKET_APP_DATA_DIR_NAME)),
      cacheRoot: api.resolve(api.join(localAppData, ROCKET_APP_DATA_DIR_NAME, "cache")),
    };
  }
  if (platform === "darwin") {
    return {
      appRoot: api.resolve(api.join(home, "Library", "Application Support", ROCKET_APP_DATA_DIR_NAME)),
      cacheRoot: api.resolve(api.join(home, "Library", "Caches", ROCKET_APP_DATA_DIR_NAME)),
    };
  }
  const dir = ROCKET_APP_DATA_DIR_NAME.toLowerCase();
  const data = absoluteEnv(api, env, "XDG_DATA_HOME") || api.join(home, ".local", "share");
  const cache = absoluteEnv(api, env, "XDG_CACHE_HOME") || api.join(home, ".cache");
  return {
    appRoot: api.resolve(api.join(data, dir)),
    cacheRoot: api.resolve(api.join(cache, dir)),
  };
}

/** Raiz padrão do Rocket (`appRoot`) quando o desktop não informa `ROCKET_APP_ROOT`. */
export function rocketDefaultAppRoot(input) {
  return rocketDefaultRoots(input).appRoot;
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
    roots.push(home(".config", "com.differentai.openwork"), "/etc/opencode");
    const xdgConfig = envValue(env, "XDG_CONFIG_HOME");
    if (xdgConfig && api.isAbsolute(xdgConfig)) roots.push(api.join(xdgConfig, "com.differentai.openwork"));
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
  if (identity !== "rocket") {
    throw new TypeError(`resolveRocketPaths: identity não suportada: ${String(identity)}`);
  }
  const api = pathApi(platform);
  const homeDir = requireAbsolute(api, input.homeDir, "homeDir");
  let appRoot;
  let cacheRoot;
  let electronUserData;
  if (typeof input.appRoot === "string" && input.appRoot.trim()) {
    // Raiz explícita (perfil de desenvolvimento ou testes): tudo dentro dela.
    appRoot = requireAbsolute(api, input.appRoot, "appRoot");
    cacheRoot = api.join(appRoot, "cache");
    electronUserData = api.join(appRoot, "electron");
  } else {
    ({ appRoot, cacheRoot } = rocketDefaultRoots({ platform, env, homeDir }));
    electronUserData = api.join(appRoot, "electron");
  }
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
    // O que está dentro das raízes do Rocket é do Rocket, então não conta como externo
    // (um `appRoot` explícito pode cair dentro de uma pasta que seria externa).
    return buildExternalRoots({ api, platform, env, homeDir })
      .filter((root) => {
        const key = comparableKey(api, platform, root);
        return key !== null && !ownedKeys.some((owned) => isSameOrInside(api, key, owned));
      })
      .filter((root, index, all) => all.indexOf(root) === index);
  }

  function workspace(root) {
    return workspaceLayout(api, requireAbsolute(api, root, "workspace root"));
  }

  return {
    appRoot,
    cacheRoot,
    electronUserData,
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
