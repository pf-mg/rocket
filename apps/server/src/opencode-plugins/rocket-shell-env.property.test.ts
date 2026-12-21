import { afterEach, describe, expect, test } from "bun:test";
import * as fc from "fast-check";
// @ts-expect-error módulo .mjs sem tipos
import { createGenerators } from "../../../../packages/paths/test-generators.mjs";

import { buildEngineEnv, ROCKET_ORIGINAL_ENV_KEY, type EngineEnvPaths } from "../engine-env.js";
import { RocketShellEnv } from "./rocket-shell-env.js";

const gen = createGenerators(fc) as {
  envWithPath(options: { platform: string }): fc.Arbitrary<Record<string, string>>;
  absolutePathFor(platform: string): fc.Arbitrary<string>;
};

const saved = process.env.ROCKET_ORIGINAL_ENV;
afterEach(() => {
  if (saved === undefined) delete process.env.ROCKET_ORIGINAL_ENV;
  else process.env.ROCKET_ORIGINAL_ENV = saved;
});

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

describe("rocket-shell-env + buildEngineEnv", () => {
  // Feature: rocket-independence, Property 2: Os comandos do agente recebem o ambiente original
  // **Validates: Requirements 1.7**
  test("Property 2: variáveis sobrescritas voltam ao valor original ou ausente", async () => {
    const hooks = await RocketShellEnv();
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const original = { ...s.original };
        const engineEnv = buildEngineEnv({
          original,
          paths: pathsFor(s.root, s.platform),
          platform: s.platform,
          disableProjectConfig: s.disableProjectConfig,
          runtimeConfigPath: s.runtimeConfigPath,
        });

        // O processo do motor carrega o ambiente isolado; o gancho lê dele.
        process.env.ROCKET_ORIGINAL_ENV = engineEnv[ROCKET_ORIGINAL_ENV_KEY];
        const recordedKeys = Object.keys(JSON.parse(engineEnv[ROCKET_ORIGINAL_ENV_KEY]).vars);
        expect(recordedKeys.length).toBeGreaterThan(0);

        const output = { env: { ...engineEnv } as Record<string, string | undefined> };
        await hooks["shell.env"]({}, output);

        for (const key of recordedKeys) {
          if (original[key] === undefined) expect(key in output.env).toBe(false);
          else expect(output.env[key]).toBe(original[key]);
        }

        // Variáveis não sobrescritas seguem como o motor as recebeu.
        for (const [key, value] of Object.entries(engineEnv)) {
          if (!recordedKeys.includes(key)) expect(output.env[key]).toBe(value);
        }
      }),
      { numRuns: 100 },
    );
  });
});
