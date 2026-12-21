import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildEngineSpawnEnv } from "./engine-spawn-env.js";
import { serverRocketPaths } from "./rocket-paths.js";

const srcDir = dirname(fileURLToPath(import.meta.url));
const desktopRuntime = join(srcDir, "..", "..", "desktop", "electron", "runtime.mjs");
const read = (path: string) => readFileSync(path, "utf8");

describe("buildEngineSpawnEnv", () => {
  const processEnv = {
    ROCKET_APP_ROOT: join(srcDir, "..", ".tmp-rocket-root"),
    PATH: "/bin",
    OPENCODE_CONFIG_DIR: "/user/opencode",
    OPENCODE_DB: "/user/opencode.db",
    XDG_CONFIG_HOME: "/user/xdg",
  };

  test("isola o motor e zera as variáveis herdadas removidas", () => {
    const env = buildEngineSpawnEnv({
      processEnv,
      extra: { OPENWORK_SERVER_URL: "http://127.0.0.1:1" },
      runtimeConfigPath: "/rocket/runtime.json",
    });
    const paths = serverRocketPaths(processEnv);
    expect(env.OPENCODE_DB).toBe(paths.engine.db);
    expect(env.XDG_CONFIG_HOME).toBe(paths.engine.config);
    expect(env.OPENCODE_CONFIG).toBe("/rocket/runtime.json");
    expect(env.OPENWORK_SERVER_URL).toBe("http://127.0.0.1:1");
    expect("OPENCODE_CONFIG_DIR" in env && env.OPENCODE_CONFIG_DIR === undefined).toBe(true);
    expect(env.ROCKET_ORIGINAL_ENV).toContain("/user/xdg");
  });
});

describe("pontos que iniciam o motor", () => {
  const spawnPoints = ["embedded.ts", "cli.ts", "engine-pool.ts"];

  test("cada chamada de createManagedOpencodeServer recebe env de buildEngineSpawnEnv", () => {
    for (const file of spawnPoints) {
      const source = read(join(srcDir, file));
      const calls = [...source.matchAll(/createManagedOpencodeServer\(\{([\s\S]*?)\n\s*\}\)/g)];
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        expect(call[1], `${file} deve usar buildEngineSpawnEnv`).toMatch(/env:\s*buildEngineSpawnEnv\(/);
      }
    }
  });

  test("nenhum outro módulo do servidor inicia o motor sem estar na lista", () => {
    const allowed = new Set([...spawnPoints, "managed-opencode.ts"]);
    const offenders = readdirSync(srcDir, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.ts$/.test(file) && !/\.test\.ts$/.test(file) && !allowed.has(file))
      .filter((file) => /createManagedOpencodeServer\(/.test(read(join(srcDir, file))));
    expect(offenders).toEqual([]);
  });

  test("o desktop não monta o ambiente do motor à mão", () => {
    const source = read(desktopRuntime);
    expect(source).not.toMatch(/withIsolatedOpencodeDatabaseEnv/);
    expect(source).not.toMatch(/env\.(OPENCODE_DB|XDG_[A-Z_]+|OPENCODE_CONFIG_DIR|OPENCODE_TEST_HOME)\s*=/);
    expect(source).toMatch(/mod\.buildEngineSpawnEnv/);
    // `opencode mcp auth` é um processo do motor iniciado pelo desktop.
    expect(source).toMatch(/buildChildEnv\(\{\}, \{ forEngine: true \}\)/);
  });
});
