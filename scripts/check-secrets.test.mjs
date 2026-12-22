import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  LOCAL_PATTERN_RULE,
  PRIVATE_IP_ALLOWLIST,
  PRIVATE_IP_RULE,
  PRIVATE_KEY_RULE,
  loadLocalPatterns,
  scanText,
} from "./check-secrets.mjs";

// Addresses are built from pieces so this file never matches the scanner itself.
const ip = (a, b, c, d) => [a, b, c, d].join(".");
const rules = (text, local = []) => scanText("x.txt", text, local).map((f) => f.rule);

test("private-network addresses are reported as secret:private-ip", () => {
  assert.equal(PRIVATE_IP_RULE, "secret:private-ip");
  for (const value of [ip(10, 0, 0, 1), ip(10, 255, 255, 255), ip(172, 16, 0, 1), ip(172, 31, 9, 9), ip(192, 168, 1, 5)]) {
    assert.deepEqual(rules(`host ${value} here`), [PRIVATE_IP_RULE], value);
  }
});

test("public, out-of-range and reserved example addresses are not reported", () => {
  for (const value of [ip(172, 15, 0, 1), ip(172, 32, 0, 1), ip(11, 0, 0, 1), ip(192, 0, 2, 10), ip(198, 51, 100, 7), ip(203, 0, 113, 9), ip(10, 300, 1, 1)]) {
    assert.deepEqual(rules(`host ${value}`), [], value);
  }
});

test("local patterns come from .scan-local.txt only when it exists", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "scan-local-"));
  try {
    assert.deepEqual(loadLocalPatterns(dir), []);
    writeFileSync(path.join(dir, ".scan-local.txt"), "# comment\n\nfoo\\.bar\\.example\n[unclosed\n");
    const patterns = loadLocalPatterns(dir);
    assert.equal(patterns.length, 2);
    assert.deepEqual(rules("see FOO.bar.example", patterns), [LOCAL_PATTERN_RULE]);
    assert.deepEqual(rules("a [unclosed literal", patterns), [LOCAL_PATTERN_RULE]);
    assert.deepEqual(rules("# comment", patterns), []);
    assert.deepEqual(rules("nothing", patterns), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("the private-ip allowlist is per-path and never covers key rules", () => {
  const value = ip(10, 0, 0, 1);
  const header = ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" ");
  assert.equal(PRIVATE_IP_ALLOWLIST.length, 3);
  for (const file of PRIVATE_IP_ALLOWLIST) {
    assert.deepEqual(scanText(file, `host ${value}`), [], file);
    assert.deepEqual(scanText(file, header).map((f) => f.rule), [PRIVATE_KEY_RULE], file);
  }
  assert.deepEqual(scanText("apps/server/src/other.test.ts", `host ${value}`).map((f) => f.rule), [PRIVATE_IP_RULE]);
});
