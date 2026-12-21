import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import * as fc from "fast-check";
import { resolveRocketPaths } from "@openwork/paths";
import { createGenerators } from "@openwork/paths/test-generators";

const gen = createGenerators(fc);

// Cenário: plataforma, home, userData atual do Electron e ambiente do usuário.
const scenario = gen.platform.chain((platform) =>
  fc.record({
    platform: fc.constant(platform),
    homeDir: gen.absolutePathFor(platform, { minDepth: 1, maxDepth: 3 }),
    currentUserData: gen.absolutePathFor(platform, { minDepth: 1, maxDepth: 4 }),
    env: gen.env({ platform }),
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

// Todo destino de escrita que o RocketPaths expõe.
function writeTargets(paths) {
  return [
    paths.appRoot,
    paths.cacheRoot,
    paths.electronUserData,
    paths.serverState,
    paths.rocketConfig,
    paths.desktopBootstrap,
    paths.resetSentinelDir,
    ...Object.values(paths.engine),
  ];
}

// Feature: rocket-independence, Property 4: Todo destino de escrita pertence ao Rocket
// **Validates: Requirements 3.1, 3.2**
test("Property 4: todo destino de escrita pertence ao Rocket e nenhum cai em Pasta_Externa", () => {
  fc.assert(
    fc.property(scenario, (input) => {
      const paths = resolveRocketPaths({ ...input, identity: "current" });
      const externals = paths.externalRoots();

      // userData dentro de uma pasta externa (ou a própria) foge do domínio do requisito.
      fc.pre(
        !buildAllExternal(input).some((root) => inside(input.platform, input.currentUserData, root)),
      );

      for (const target of writeTargets(paths)) {
        assert.equal(paths.isRocketOwned(target), true, `não é do Rocket: ${target}`);
        for (const root of externals) {
          assert.equal(
            inside(input.platform, target, root),
            false,
            `destino ${target} dentro da pasta externa ${root}`,
          );
        }
      }
      for (const root of externals) {
        assert.equal(paths.isRocketOwned(root), false, `pasta externa vista como do Rocket: ${root}`);
      }
    }),
    { numRuns: 200 },
  );
});

// As raízes externas sem o filtro de appRoot: calculadas com um userData neutro,
// que não coincide com nenhuma delas.
function buildAllExternal(input) {
  const api = pathApi(input.platform);
  const neutral = input.platform === "win32" ? "Z:\\rocket-neutral" : "/rocket-neutral";
  assert.ok(api.isAbsolute(neutral));
  return resolveRocketPaths({ ...input, currentUserData: neutral, identity: "current" }).externalRoots();
}

// Feature: rocket-independence, Property 4: Todo destino de escrita pertence ao Rocket
// **Validates: Requirements 3.1, 3.2**
test("Property 4: isRocketOwned ignora separadores e caixa no Windows e rejeita irmãos e relativos", () => {
  fc.assert(
    fc.property(
      scenario,
      gen.pathSegment,
      fc.boolean(),
      fc.boolean(),
      (input, child, swapSep, swapCase) => {
        const paths = resolveRocketPaths({ ...input, identity: "current" });
        const api = pathApi(input.platform);

        let inner = api.join(paths.engine.data, child);
        if (input.platform === "win32") {
          if (swapSep) inner = inner.replace(/\\/g, "/");
          if (swapCase) inner = inner.toUpperCase();
        }
        assert.equal(paths.isRocketOwned(inner), true, `deveria ser do Rocket: ${inner}`);

        // Pasta irmã com o mesmo prefixo não é do Rocket.
        assert.equal(paths.isRocketOwned(`${paths.appRoot}-irmao`), false);
        // Caminho relativo nunca é do Rocket.
        assert.equal(paths.isRocketOwned(child), false);
      },
    ),
    { numRuns: 200 },
  );
});

// Feature: rocket-independence, Property 5: O reset só apaga o que é do Rocket
// **Validates: Requirements 3.3, 5.3**
test("Property 5: a pasta do sentinela é do Rocket mas fica fora do appRoot e do cacheRoot, e o bootstrap fica em rocketConfig", () => {
  fc.assert(
    fc.property(scenario, (input) => {
      const paths = resolveRocketPaths({ ...input, identity: "current" });
      assert.equal(paths.isRocketOwned(paths.resetSentinelDir), true);
      assert.equal(inside(input.platform, paths.resetSentinelDir, paths.appRoot), false);
      assert.equal(inside(input.platform, paths.resetSentinelDir, paths.cacheRoot), false);
      assert.equal(inside(input.platform, paths.appRoot, paths.resetSentinelDir), false);
      assert.equal(inside(input.platform, paths.desktopBootstrap, paths.rocketConfig), true);
    }),
    { numRuns: 200 },
  );
});
