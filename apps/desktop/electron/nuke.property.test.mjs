import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import * as fc from "fast-check";
import { resolveRocketPaths } from "@openwork/paths";
import { createGenerators } from "@openwork/paths/test-generators";

import { buildNukeManifest } from "./nuke.mjs";

const gen = createGenerators(fc);

// Cenário: plataforma, home, userData, ambiente e workspaces (absolutos ou relativos).
const scenario = gen.platform.chain((platform) =>
  fc.record({
    platform: fc.constant(platform),
    homedir: gen.absolutePathFor(platform, { minDepth: 1, maxDepth: 3 }),
    userDataPath: gen.absolutePathFor(platform, { minDepth: 1, maxDepth: 4 }),
    env: gen.env({ platform, keys: ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "APPDATA", "LOCALAPPDATA"] }),
    workspacePaths: fc.array(fc.oneof(gen.absolutePathFor(platform), gen.pathSegment), { maxLength: 3 }),
    preserveBootstrap: fc.boolean(),
  }),
);

function pathApi(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

function key(platform, value) {
  const api = pathApi(platform);
  const raw = platform === "win32" ? value.replace(/\//g, "\\") : value;
  const resolved = api.resolve(raw);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

function inside(platform, value, root) {
  const api = pathApi(platform);
  const k = key(platform, value);
  const r = key(platform, root);
  return k === r || k.startsWith(r.endsWith(api.sep) ? r : r + api.sep);
}

// Feature: rocket-independence, Property 5: O reset só apaga o que é do Rocket
// **Validates: Requirements 3.3, 5.3**
test("Property 5: todo alvo do reset é do Rocket ou fica em <workspace>/.rocket/, e nenhum toca Pasta_Externa", () => {
  fc.assert(
    fc.property(scenario, (input) => {
      const { platform } = input;
      const api = pathApi(platform);
      const paths = resolveRocketPaths({
        platform,
        env: input.env,
        homeDir: input.homedir,
        identity: "current",
        currentUserData: input.userDataPath,
      });
      const externals = paths.externalRoots();

      const workspaceRocketDirs = input.workspacePaths
        .filter((value) => api.isAbsolute(value))
        .map((value) => paths.workspace(value).dir);

      // Fora do domínio do requisito: workspace dentro de uma pasta externa.
      fc.pre(
        !workspaceRocketDirs.some((dir) => externals.some((root) => inside(platform, dir, root))),
      );

      const { deletePaths } = buildNukeManifest(input);
      assert.ok(deletePaths.length >= 2, "o reset deve ter ao menos appRoot e cacheRoot");

      for (const target of deletePaths) {
        const owned = paths.isRocketOwned(target);
        const inWorkspace = workspaceRocketDirs.some((dir) => inside(platform, target, dir));
        assert.ok(owned || inWorkspace, `alvo fora do Rocket: ${target}`);

        for (const root of externals) {
          assert.equal(inside(platform, target, root), false, `alvo ${target} dentro da pasta externa ${root}`);
          assert.equal(inside(platform, root, target), false, `alvo ${target} contém a pasta externa ${root}`);
        }
      }
    }),
    { numRuns: 200 },
  );
});
