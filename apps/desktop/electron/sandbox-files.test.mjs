import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readSandboxExport, readSandboxImport, sandboxFileName, writeSandboxExport } from "./sandbox-files.mjs";

test("copies bytes through regular files and preserves symlinks and existing destinations", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rocket-sandbox-files-"));
  try {
    const original = path.join(root, "source.bin");
    const destination = path.join(root, "dest.bin");
    const link = path.join(root, "link");
    const bytes = Buffer.from([0, 5, 127, 255]);
    await writeFile(original, bytes);
    await symlink(original, link);
    assert.deepEqual(await readSandboxImport(original), bytes);
    await assert.rejects(readSandboxImport(link), /arquivo regular/);
    await assert.rejects(readSandboxImport(root), /arquivo regular/);
    await writeSandboxExport(destination, await readSandboxExport(new Response(bytes)));
    assert.deepEqual(await readFile(destination), bytes);
    assert.equal((await stat(destination)).mode & 0o777, 0o600);
    await assert.rejects(writeSandboxExport(destination, Buffer.from("different")), /Já existe/);
    await assert.rejects(writeSandboxExport(link, Buffer.from("different")), /Já existe/);
    assert.deepEqual(await readFile(destination), bytes);
    assert.deepEqual(await readFile(original), bytes);
    await writeFile(original, Buffer.alloc(65_537));
    await assert.rejects(readSandboxImport(original), /64 KiB/);
    await assert.rejects(readSandboxExport(new Response(new Uint8Array(65_537))), /64 KiB/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("only accepts a single guest filename", () => {
  assert.equal(sandboxFileName("saída 'final'.txt"), true);
  for (const invalid of ["", ".", "..", "../out.txt", "a/b", "a\\b", "a\nb", "x".repeat(256)]) {
    assert.equal(sandboxFileName(invalid), false);
  }
});
