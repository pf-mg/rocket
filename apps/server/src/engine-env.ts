/**
 * Ambiente do motor embutido (spec rocket-independence, tarefa 1.4).
 *
 * Função pura: recebe o ambiente original e devolve o ambiente isolado do
 * motor. Não lê `process.env` nem toca o disco.
 */

type Platform = "win32" | "darwin" | "linux";

/** Subconjunto estrutural de `RocketPaths` (packages/paths) usado aqui. */
export interface EngineEnvPaths {
  engine: {
    config: string;
    data: string;
    state: string;
    cache: string;
    db: string;
    managed: string;
  };
}

export interface EngineEnvInput {
  original: Record<string, string | undefined>;
  paths: EngineEnvPaths;
  platform: Platform;
  disableProjectConfig: boolean;
  runtimeConfigPath: string;
}

export const ROCKET_ORIGINAL_ENV_KEY = "ROCKET_ORIGINAL_ENV";
export const ROCKET_ORIGINAL_ENV_VERSION = 1;

const REMOVED_INHERITED = [
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_DB",
  "OPENCODE_TEST_HOME",
] as const;

const DISABLE_FLAGS = [
  "OPENCODE_DISABLE_CLAUDE_CODE",
  "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT",
  "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
  "OPENCODE_DISABLE_EXTERNAL_SKILLS",
  "OPENCODE_DISABLE_AUTOUPDATE",
] as const;

const PROJECT_CONFIG_FLAG = "OPENCODE_DISABLE_PROJECT_CONFIG";

export function buildEngineEnv(input: EngineEnvInput): Record<string, string> {
  const { original, paths, disableProjectConfig, runtimeConfigPath } = input;

  const overrides: Record<string, string> = {
    XDG_CONFIG_HOME: paths.engine.config,
    XDG_DATA_HOME: paths.engine.data,
    XDG_STATE_HOME: paths.engine.state,
    XDG_CACHE_HOME: paths.engine.cache,
    OPENCODE_DB: paths.engine.db,
    OPENCODE_TEST_MANAGED_CONFIG_DIR: paths.engine.managed,
    OPENCODE_CONFIG: runtimeConfigPath,
  };
  for (const flag of DISABLE_FLAGS) overrides[flag] = "1";
  if (disableProjectConfig) overrides.OPENCODE_DISABLE_PROJECT_CONFIG = "1";

  // Variáveis sobrescritas ou removidas: o plugin shell.env as restaura.
  const recorded: Record<string, string | null> = {};
  for (const key of [...Object.keys(overrides), ...REMOVED_INHERITED, PROJECT_CONFIG_FLAG]) {
    recorded[key] = original[key] ?? null;
  }

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(original)) {
    if (typeof value === "string") env[key] = value;
  }
  for (const key of REMOVED_INHERITED) delete env[key];
  // A flag vale 1 exatamente quando `disableProjectConfig` é verdadeiro: um valor herdado não vaza.
  delete env[PROJECT_CONFIG_FLAG];
  Object.assign(env, overrides);

  env[ROCKET_ORIGINAL_ENV_KEY] = JSON.stringify({
    version: ROCKET_ORIGINAL_ENV_VERSION,
    vars: recorded,
  });
  return env;
}
