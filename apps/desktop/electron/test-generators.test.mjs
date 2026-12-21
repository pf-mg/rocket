import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import * as fc from "fast-check";
import { ENV_KEYS, createGenerators, listTree, materializeFileTree } from "@openwork/paths/test-generators";

const gen = createGenerators(fc);

test("env generator só produz chaves conhecidas e caminhos absolutos", () => {
  fc.assert(
    fc.property(gen.platform.chain((p) => gen.env({ platform: p }).map((e) => ({ p, e }))), ({ p, e }) => {
      for (const [key, value] of Object.entries(e)) {
        assert.ok(ENV_KEYS.includes(key));
        assert.match(value, p === "win32" ? /^[C-E]:\\/ : /^\//);
      }
    }),
    { numRuns: 50 },
  );
});

test("caminhos gerados não têm segmentos vazios nem espaços nas pontas", () => {
  fc.assert(
    fc.property(gen.pathSegment, (s) => s.length > 0 && s === s.trim() && !/[\\/]/.test(s)),
    { numRuns: 100 },
  );
});

test("árvores são materializadas na pasta temporária e removidas no cleanup", () => {
  fc.assert(
    fc.property(gen.fileTree(), (files) => {
      const tree = materializeFileTree(files);
      try {
        assert.deepEqual(listTree(tree.root), files.map((f) => f.rel).sort());
      } finally {
        tree.cleanup();
      }
      assert.equal(fs.existsSync(tree.root), false);
    }),
    { numRuns: 25 },
  );
});
