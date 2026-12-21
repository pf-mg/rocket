import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as fc from "fast-check";

import { resolveBinaryInfoIn } from "./runtime.mjs";

const base = path.resolve(os.tmpdir(), "rocket-binary-property");
const segment = fc.stringMatching(/^[a-z0-9]{1,8}$/);
const dir = (root) =>
  fc.array(segment, { minLength: 1, maxLength: 3 }).map((parts) => path.join(base, root, ...parts));

function isInside(candidate, root) {
  const rel = path.relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// Cenário: pastas do pacote, pastas externas (PATH, ~/.opencode/bin e outras) e
// quais delas têm um arquivo opencode existente.
const scenario = fc.record({
  sidecarDirs: fc.uniqueArray(dir("pkg"), { maxLength: 3 }),
  extraPaths: fc.uniqueArray(dir("extra"), { maxLength: 2 }),
  pathDirs: fc.uniqueArray(dir("path"), { maxLength: 4 }),
  otherDirs: fc.uniqueArray(dir("other"), { maxLength: 3 }),
  userHomeBin: fc.boolean(),
  externalExists: fc.boolean(),
  packagedExists: fc.boolean(),
});

// Feature: rocket-independence, Property 3: Em pacote instalado só o motor embutido é executado
// **Validates: Requirements 2.1, 2.3**
test("Property 3: com packaged=true o binário vem só do pacote ou não é encontrado", () => {
  fc.assert(
    fc.property(scenario, (s) => {
      const homeBin = path.join(base, "home", ".opencode", "bin");
      const externalDirs = [...s.pathDirs, ...s.otherDirs, ...(s.userHomeBin ? [homeBin] : [])];
      const withFile = new Set([
        ...(s.externalExists ? externalDirs : []),
        ...(s.packagedExists ? [...s.sidecarDirs, ...s.extraPaths] : []),
      ]);
      const exists = (file) => withFile.has(path.dirname(file));

      const result = resolveBinaryInfoIn({
        baseName: "opencode",
        sidecarDirs: s.sidecarDirs,
        extraPaths: s.extraPaths,
        packaged: true,
        pathEnv: [...s.pathDirs, ...s.otherDirs, homeBin].join(path.delimiter),
        exists,
      });

      if (result === null) {
        // Sem arquivo no pacote, a resolução não acha nada (o chamador lança EngineMissingError).
        assert.ok(!s.packagedExists || (s.sidecarDirs.length === 0 && s.extraPaths.length === 0));
        return;
      }
      const allowed = [...s.sidecarDirs, ...s.extraPaths];
      assert.ok(
        allowed.some((root) => isInside(result.path, root)),
        `caminho externo devolvido: ${result.path}`,
      );
      assert.equal(result.source, "bundled");
      assert.ok(!externalDirs.some((root) => isInside(result.path, root)));
    }),
    { numRuns: 200 },
  );
});
