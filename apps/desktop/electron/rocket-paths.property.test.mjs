import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import * as fc from "fast-check";
import { resolveRocketPaths } from "@openwork/paths";
import { createGenerators } from "@openwork/paths/test-generators";

const gen = createGenerators(fc);

// Cenário: plataforma, home, ambiente do usuário e, opcionalmente, um appRoot explícito.
// Sem appRoot vale a raiz padrão do Rocket. O appRoot explícito nasce sob uma pasta
// própria ("rocket-profile"), que nenhuma Pasta_Externa contém, então o cenário já é
// válido por construção e não precisa de descarte.
const scenario = gen.platform.chain((platform) =>
  fc.record({
    platform: fc.constant(platform),
    homeDir: gen.absolutePathFor(platform, { minDepth: 1, maxDepth: 3 }),
    appRoot: fc.option(
      fc.array(gen.pathSegment, { minLength: 1, maxLength: 3 }).map((parts) =>
        platform === "win32"
          ? `C:\\rocket-profile\\${parts.join("\\")}`
          : `/rocket-profile/${parts.join("/")}`,
      ),
      { nil: undefined },
    ),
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
// **Validates: Requirements 3.1, 4.2, 4.3**
test("Property 4: todo destino de escrita pertence ao Rocket e nenhum cai em Pasta_Externa", () => {
  fc.assert(
    fc.property(scenario, (input) => {
      const paths = resolveRocketPaths({ ...input, identity: "rocket" });
      const externals = paths.externalRoots();

      // As pastas legadas do OpenWork continuam sendo externas, em qualquer plataforma.
      const api = pathApi(input.platform);
      const home = api.resolve(input.homeDir);
      const appData = input.env.APPDATA || api.join(home, "AppData", "Roaming");
      const legacyBase =
        input.platform === "win32"
          ? appData
          : input.platform === "darwin"
            ? api.join(home, "Library", "Application Support")
            : api.join(home, ".config");
      const legacy = api.join(legacyBase, "com.differentai.openwork");
      assert.ok(
        externals.some((root) => key(input.platform, root) === key(input.platform, legacy)),
        `externalRoots() não inclui ${legacy}`,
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

// Feature: rocket-independence, Property 4: Todo destino de escrita pertence ao Rocket
// **Validates: Requirements 3.1, 4.2, 4.3**
test("Property 4: isRocketOwned ignora separadores e caixa no Windows e rejeita irmãos e relativos", () => {
  fc.assert(
    fc.property(
      scenario,
      gen.pathSegment,
      fc.boolean(),
      fc.boolean(),
      (input, child, swapSep, swapCase) => {
        const paths = resolveRocketPaths({ ...input, identity: "rocket" });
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
      const paths = resolveRocketPaths({ ...input, identity: "rocket" });
      assert.equal(paths.isRocketOwned(paths.resetSentinelDir), true);
      assert.equal(inside(input.platform, paths.resetSentinelDir, paths.appRoot), false);
      assert.equal(inside(input.platform, paths.resetSentinelDir, paths.cacheRoot), false);
      assert.equal(inside(input.platform, paths.appRoot, paths.resetSentinelDir), false);
      assert.equal(inside(input.platform, paths.desktopBootstrap, paths.rocketConfig), true);
    }),
    { numRuns: 200 },
  );
});
