import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as fc from "fast-check";
import { createGenerators, listTree, materializeFileTree } from "@openwork/paths/test-generators";

import { exportWorkspaceConfig, importWorkspaceConfig, isExternalConfigPath } from "./workspace-archive.mjs";

const gen = createGenerators(fc);

// Lê os nomes das entradas do diretório central do ZIP.
function zipNames(buffer) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i += 1) {
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extra = buffer.readUInt16LE(cursor + 30);
    const comment = buffer.readUInt16LE(cursor + 32);
    names.push(buffer.toString("utf8", cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + extra + comment;
  }
  return names;
}

const EXTERNAL_ENTRIES = [
  "opencode.json",
  "opencode.jsonc",
  ".opencode/agents/a.md",
  ".claude/settings.json",
  "CLAUDE.md",
  ".agents/skills/x/SKILL.md",
];

// Segmentos de usuário que nunca colidem com nomes externos ou ignorados.
const userRel = gen.pathSegment
  .filter((s) => !/^(\.?opencode|\.claude|claude\.md|\.agents|\.rocket|node_modules|\.git|\.env.*|opencode\.jsonc?)$/i.test(s))
  .filter((s) => !/\.(key|pem|p12|pfx)$/i.test(s) && !/^credentials\.(json|ya?ml)$/i.test(s));

test("Property 7: a exportação não leva configuração externa", async () => {
  const tree = fc.record({
    user: fc.uniqueArray(
      fc.record({ rel: fc.array(userRel, { minLength: 1, maxLength: 3 }).map((p) => p.join("/")), content: fc.string({ maxLength: 32 }) }),
      { maxLength: 6, selector: (f) => f.rel.toLowerCase() },
    ),
    rocket: fc.uniqueArray(fc.record({ rel: userRel.map((s) => `.rocket/skills/${s}.md`), content: fc.string({ maxLength: 32 }) }), {
      minLength: 1, maxLength: 4, selector: (f) => f.rel.toLowerCase(),
    }),
    prefix: fc.option(fc.array(userRel, { minLength: 1, maxLength: 2 }).map((p) => p.join("/")), { nil: "" }),
  });
  await fc.assert(
    fc.asyncProperty(tree, async ({ user, rocket, prefix }) => {
      const userFiles = user.filter((f) => !user.some((g) => g.rel.toLowerCase().startsWith(`${f.rel.toLowerCase()}/`)));
      const external = EXTERNAL_ENTRIES.flatMap((rel) => [
        { rel, content: "ext" },
        ...(prefix ? [{ rel: `${prefix}/${rel}`, content: "ext" }] : []),
      ]);
      const all = [...userFiles, ...rocket, ...external]
        .filter((f, i, arr) => arr.findIndex((g) => g.rel.toLowerCase() === f.rel.toLowerCase()) === i)
        .filter((f, _i, arr) => !arr.some((g) => g !== f && g.rel.toLowerCase().startsWith(`${f.rel.toLowerCase()}/`)));
      const ws = materializeFileTree(all);
      const out = await mkdtemp(path.join(os.tmpdir(), "rocket-export-"));
      try {
        const outputPath = path.join(out, "w.zip");
        await exportWorkspaceConfig({ workspace: { id: "w", name: "w", path: ws.root }, outputPath });
        const names = zipNames(await readFile(outputPath)).filter((n) => n !== "manifest.json");
        assert.ok(names.every((n) => !isExternalConfigPath(n)), `externo exportado: ${names}`);
        const expected = all.filter((f) => !isExternalConfigPath(f.rel)).map((f) => f.rel).sort();
        assert.deepEqual([...names].sort(), expected);
        // Importação simétrica: tudo volta, nada externo é gravado.
        const target = path.join(out, "t");
        await importWorkspaceConfig({ archivePath: outputPath, targetDir: target, name: null });
        const imported = listTree(target).filter((r) => r !== ".rocket/config.json");
        assert.deepEqual(imported, expected.filter((r) => r !== ".rocket/config.json"));
      } finally {
        ws.cleanup();
        await rm(out, { recursive: true, force: true });
      }
    }),
    { numRuns: 100 },
  );
});

test("exportação ignora node_modules, .git, segredos e configuração externa", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rocket-export-unit-"));
  try {
    const ws = path.join(root, "ws");
    for (const [rel, content] of [
      [".rocket/config.json", "{}"],
      ["src/a.txt", "a"],
      ["node_modules/p/i.js", "x"],
      [".git/HEAD", "ref"],
      [".env", "SEGREDO=1"],
      ["opencode.json", "{}"],
      ["sub/CLAUDE.md", "x"],
    ]) {
      await mkdir(path.dirname(path.join(ws, rel)), { recursive: true });
      await writeFile(path.join(ws, rel), content);
    }
    const zip = path.join(root, "o.zip");
    const result = await exportWorkspaceConfig({ workspace: { id: "w", name: "w", path: ws }, outputPath: zip });
    assert.deepEqual(zipNames(await readFile(zip)).sort(), [".rocket/config.json", "manifest.json", "src/a.txt"]);
    assert.deepEqual(result.excluded, [".env"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
