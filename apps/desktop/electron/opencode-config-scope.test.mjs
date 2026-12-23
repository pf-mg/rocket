// Escopo da configuração do motor (spec rocket-independence, 4.7; requisitos 6.3 e 6.4):
// o escopo `project` nunca aponta para dentro do workspace.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import { resolveOpencodeConfigCandidates } from "./opencode-config-scope.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

test("os escopos project e global resolvem para a mesma configuração global do Rocket", () => {
  const root = path.join(path.sep, "rocket", "config", "opencode");
  const expected = [path.join(root, "opencode.jsonc"), path.join(root, "opencode.json")];
  assert.deepEqual(resolveOpencodeConfigCandidates("global", root), expected);
  assert.deepEqual(resolveOpencodeConfigCandidates("project", root), expected);
});

test("escopo desconhecido é recusado", () => {
  assert.throws(() => resolveOpencodeConfigCandidates("workspace", "/x"), /scope must be/);
});

// **Validates: Requirements 6.3, 6.4**
test("propriedade: nenhum candidato fica fora da pasta global, para qualquer escopo", () => {
  fc.assert(
    fc.property(
      fc.constantFrom("project", "global"),
      fc.array(fc.stringMatching(/^[a-z0-9 _-]{1,8}$/), { minLength: 1, maxLength: 4 }),
      (scope, parts) => {
        const root = path.join(path.sep, "rocket", ...parts);
        for (const candidate of resolveOpencodeConfigCandidates(scope, root)) {
          assert.equal(path.dirname(candidate), root);
        }
      },
    ),
  );
});

test("main.mjs usa o módulo de escopo e não conhece mais o caminho do opencode.json do workspace", () => {
  const source = fs.readFileSync(path.join(here, "main.mjs"), "utf8");
  assert.match(source, /resolveOpencodeConfigCandidates\(scope, globalOpencodeRoot\(\)\)/);
  assert.doesNotMatch(source, /workspaceOpencodeConfigCandidates|resolveWorkspaceOpencodeConfigPath/);
});
