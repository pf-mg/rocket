import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as fc from "fast-check";
import { resolveRocketPaths } from "@openwork/paths";
import { createGenerators } from "@openwork/paths/test-generators";
import { ensureRocketProfile, rocketProfileDirs } from "./rocket-profile.mjs";

const gen = createGenerators(fc);

// Pastas_Legadas e Pastas_Externas, relativas ao HOME falso.
const FOREIGN_DIRS = [
  ["AppData", "Roaming", "com.differentai.openwork"],
  ["AppData", "Roaming", "openwork"],
  [".config", "opencode"],
  [".config", "openwork"],
  [".local", "share", "opencode"],
  [".claude"],
  [".agents"],
];

// Hash de caminho relativo e conteúdo de cada arquivo e pasta sob `root`.
function snapshot(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        out.push(`d:${rel}`);
        walk(full);
      } else {
        out.push(`f:${rel}:${createHash("sha256").update(fs.readFileSync(full)).digest("hex")}`);
      }
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out.sort();
}

function populate(home, trees) {
  FOREIGN_DIRS.forEach((parts, index) => {
    const base = path.join(home, ...parts);
    fs.mkdirSync(base, { recursive: true });
    for (const file of trees[index]) {
      const target = path.join(base, ...file.rel.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.content);
    }
  });
}

async function initialize(root, home) {
  const appData = path.join(home, "AppData", "Roaming");
  const paths = resolveRocketPaths({
    platform: process.platform,
    identity: "rocket",
    homeDir: home,
    appRoot: path.join(root, "rocket-root"),
    env: { APPDATA: appData, LOCALAPPDATA: path.join(home, "AppData", "Local") },
  });
  await ensureRocketProfile(paths);
  return Object.fromEntries(rocketProfileDirs(paths).map((dir) => [path.relative(root, dir).split(path.sep).join("/"), snapshot(dir)]));
}

// Feature: rocket-independence, Property 6: O estado inicial independe do legado
// **Validates: Requirements 5.1, 5.2, 5.3, 6.4**
test("Property 6: iniciar o perfil com pastas legadas e externas povoadas dá o mesmo estado que com elas vazias, sem alterá-las", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(gen.fileTree({ maxFiles: 4 }), { minLength: FOREIGN_DIRS.length, maxLength: FOREIGN_DIRS.length }), async (trees) => {
      const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rocket-p6-")));
      try {
        const populatedRoot = path.join(base, "populated");
        const emptyRoot = path.join(base, "empty");
        const populatedHome = path.join(populatedRoot, "home");
        const emptyHome = path.join(emptyRoot, "home");
        populate(populatedHome, trees);
        populate(emptyHome, FOREIGN_DIRS.map(() => []));

        const foreignBefore = snapshot(populatedHome);
        const emptyBefore = snapshot(emptyHome);

        const populatedState = await initialize(populatedRoot, populatedHome);
        const emptyState = await initialize(emptyRoot, emptyHome);

        assert.deepEqual(populatedState, emptyState);
        assert.deepEqual(snapshot(populatedHome), foreignBefore);
        assert.deepEqual(snapshot(emptyHome), emptyBefore);
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    }),
    { numRuns: 100 },
  );
});
