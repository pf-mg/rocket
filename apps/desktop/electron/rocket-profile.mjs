import { mkdir } from "node:fs/promises";

/** Pastas que o Rocket cria no primeiro uso, todas dentro das Pastas_do_Rocket. */
export function rocketProfileDirs(paths) {
  const dirs = [
    paths.appRoot,
    paths.cacheRoot,
    paths.serverState,
    paths.rocketConfig,
    paths.engine.config,
    paths.engine.data,
    paths.engine.state,
    paths.engine.cache,
    paths.engine.managed,
  ];
  return [...new Set(dirs)];
}

/**
 * Cria a estrutura vazia das Pastas_do_Rocket (início limpo). Só consulta
 * `RocketPaths`: nenhuma Pasta_Legada ou Pasta_Externa é lida, copiada ou
 * importada. Se uma pasta não puder ser criada, falha com o caminho e o motivo;
 * o motor nunca começa com pastas externas como alternativa.
 */
export async function ensureRocketProfile(paths) {
  for (const dir of rocketProfileDirs(paths)) {
    try {
      await mkdir(dir, { recursive: true });
    } catch (error) {
      const code = error?.code ? ` (${error.code})` : "";
      const reason = error instanceof Error ? error.message : String(error);
      const failure = new Error(`Rocket could not create its folder ${dir}${code}: ${reason}`, { cause: error });
      failure.code = "rocket_profile_unavailable";
      failure.path = dir;
      throw failure;
    }
  }
  return paths;
}
