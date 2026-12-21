/**
 * Ambiente de cada processo do motor (spec rocket-independence, tarefa 1.9).
 *
 * Único caminho dos pontos que iniciam o motor (`embedded.ts`, `cli.ts`,
 * o template de `engine-pool.ts` e o desktop) até `buildEngineEnv`.
 */
import { buildEngineEnv } from "./engine-env.js";
import { serverRocketPaths, type RocketPaths } from "./rocket-paths.js";

export interface EngineSpawnEnvInput {
  /** Variáveis do Rocket para o motor (URL do servidor, token, proxy...). */
  extra?: Record<string, string | undefined>;
  runtimeConfigPath: string;
  processEnv?: Record<string, string | undefined>;
  paths?: RocketPaths;
  disableProjectConfig?: boolean;
}

export function buildEngineSpawnEnv(input: EngineSpawnEnvInput): Record<string, string | undefined> {
  const processEnv = input.processEnv ?? process.env;
  const original = { ...processEnv, ...input.extra };
  const env: Record<string, string | undefined> = buildEngineEnv({
    original,
    paths: input.paths ?? serverRocketPaths(processEnv),
    platform: process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux",
    disableProjectConfig: input.disableProjectConfig ?? false,
    runtimeConfigPath: input.runtimeConfigPath,
  });
  // O spawn mescla `process.env` por baixo; as chaves removidas precisam
  // aparecer como `undefined` para não voltarem por esse caminho.
  for (const key of Object.keys(processEnv)) {
    if (!(key in env)) env[key] = undefined;
  }
  return env;
}
