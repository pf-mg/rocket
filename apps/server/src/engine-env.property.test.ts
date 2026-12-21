import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
// @ts-expect-error módulo .mjs sem tipos
import { createGenerators } from "../../../packages/paths/test-generators.mjs";

import { buildEngineEnv, ROCKET_ORIGINAL_ENV_KEY, type EngineEnvPaths } from "./engine-env.js";

const gen = createGenerators(fc) as {
  envWithPath(options: { platform: string }): fc.Arbitrary<Record<string, string>>;
  absolutePathFor(platform: string): fc.Arbitrary<string>;
};

const PRESERVED = ["HOME", "USERPROFILE", "PATH", "APPDATA", "LOCALAPPDATA"] as const;
const REDIRECTED = [
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "OPENCODE_DB",
  "OPENCODE_TEST_MANAGED_CONFIG_DIR",
  "OPENCODE_CONFIG",
] as const;
const REMOVED = [
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_TEST_HOME",
] as const;
const FLAGS = [
  "OPENCODE_DISABLE_CLAUDE_CODE",
  "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT",
  "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
  "OPENCODE_DISABLE_EXTERNAL_SKILLS",
  "OPENCODE_DISABLE_AUTOUPDATE",
] as const;

const scenario = fc
  .constantFrom("win32", "darwin", "linux")
  .chain((platform) =>
    fc.record({
      platform: fc.constant(platform as "win32" | "darwin" | "linux"),
      original: gen.envWithPath({ platform }),
      root: gen.absolutePathFor(platform),
      runtimeConfigPath: gen.absolutePathFor(platform),
      disableProjectConfig: fc.boolean(),
    }),
  );

function pathsFor(root: string, platform: string): EngineEnvPaths {
  const sep = platform === "win32" ? "\\" : "/";
  const j = (n: string) => `${root}${sep}${n}`;
  return {
    engine: {
      config: j("engine-config"),
      data: j("engine-data"),
      state: j("engine-state"),
      cache: j("engine-cache"),
      db: j("engine-data") + sep + "opencode.db",
      managed: j("engine-managed"),
    },
  };
}

describe("buildEngineEnv", () => {
  // Feature: rocket-independence, Property 1: O ambiente do motor é isolado e preserva o usuário
  // **Validates: Requirements 1.1, 1.3, 1.4, 1.5, 1.6, 1.7**
  test("Property 1: ambiente isolado e preserva o usuário", () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const paths = pathsFor(s.root, s.platform);
        const original = { ...s.original };
        const snapshot = JSON.stringify(original);
        const env = buildEngineEnv({
          original,
          paths,
          platform: s.platform,
          disableProjectConfig: s.disableProjectConfig,
          runtimeConfigPath: s.runtimeConfigPath,
        });

        // Não altera a entrada.
        expect(JSON.stringify(original)).toBe(snapshot);

        // Preserva variáveis do usuário.
        for (const key of PRESERVED) expect(env[key]).toBe(original[key]);

        // Redireciona para pastas do Rocket.
        expect(env.XDG_CONFIG_HOME).toBe(paths.engine.config);
        expect(env.XDG_DATA_HOME).toBe(paths.engine.data);
        expect(env.XDG_STATE_HOME).toBe(paths.engine.state);
        expect(env.XDG_CACHE_HOME).toBe(paths.engine.cache);
        expect(env.OPENCODE_DB).toBe(paths.engine.db);
        expect(env.OPENCODE_TEST_MANAGED_CONFIG_DIR).toBe(paths.engine.managed);
        expect(env.OPENCODE_CONFIG).toBe(s.runtimeConfigPath);

        // Remove herdadas.
        for (const key of REMOVED) expect(key in env).toBe(false);

        // Flags de desativação.
        for (const flag of FLAGS) expect(env[flag]).toBe("1");
        if (s.disableProjectConfig) expect(env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe("1");
        else expect(env.OPENCODE_DISABLE_PROJECT_CONFIG).toBeUndefined();

        // ROCKET_ORIGINAL_ENV guarda os originais das variáveis sobrescritas/removidas.
        // Ausente vira "" e JSON.parse falha, reprovando o caso.
        const recorded = JSON.parse(env[ROCKET_ORIGINAL_ENV_KEY] ?? "");
        for (const key of [...REDIRECTED, ...REMOVED]) {
          expect(recorded.vars[key]).toBe(original[key] ?? null);
        }

        // Demais variáveis do original seguem intactas.
        for (const [key, value] of Object.entries(original)) {
          if (
            value !== undefined &&
            !(REDIRECTED as readonly string[]).includes(key) &&
            !(REMOVED as readonly string[]).includes(key) &&
            !(FLAGS as readonly string[]).includes(key)
          ) {
            expect(env[key]).toBe(value);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});
