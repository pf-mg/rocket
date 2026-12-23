/**
 * Marcadores de dependências da pasta de configuração do motor.
 *
 * Com plugins na lista, o motor 1.18.18 instala `@opencode-ai/plugin` na pasta
 * de configuração antes de carregar os plugins (`Config.waitForDependencies`) e,
 * sem rede, espera as tentativas do npm por mais de 70 s antes de responder.
 * Ele pula a instalação quando `node_modules` existe e o `package-lock.json`
 * já lista as dependências. Os plugins do Rocket são arquivos compilados por
 * caminho e não importam esse pacote em tempo de execução, então os marcadores
 * são preparados antes de iniciar o motor.
 *
 * Sem imports relativos: o módulo também é carregado direto pelo Node nos testes.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function ensureEngineDependencyMarkers(paths: { engine: { config: string } }): void {
  try {
    const dir = join(paths.engine.config, "opencode");
    const dependencies = { "@opencode-ai/plugin": "*" };
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    const write = (name: string, value: unknown) => {
      const file = join(dir, name);
      const content = JSON.stringify(value);
      let current: string | null = null;
      try {
        current = readFileSync(file, "utf8");
      } catch {}
      if (current !== content) writeFileSync(file, content);
    };
    write("package.json", { dependencies });
    write("package-lock.json", { packages: { "": { dependencies } } });
  } catch (error) {
    console.warn("[engine-dependency-markers] não foi possível preparar a pasta de configuração do motor:", error);
  }
}
