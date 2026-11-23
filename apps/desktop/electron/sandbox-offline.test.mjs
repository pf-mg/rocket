import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verifySandboxBundle } from "./sandbox-offline.mjs";

test("the packaged sandbox rejects modified resources and an unexpected image reference", async () => {
  const directory = await mkdtemp(join(tmpdir(), "rocket-sandbox-bundle-"));
  try {
    await mkdir(join(directory, "plugin"));
    const contents = "test fixture";
    const hash = createHash("sha256").update(contents).digest("hex");
    const files = {};
    for (const file of ["image.oci.tar", "plugin/package.json", "plugin/server.js"]) {
      files[file] = hash;
      await writeFile(join(directory, file), contents);
    }
    const digest = "0".repeat(64);
    const image = `localhost/rocket-sandbox:alpine-${digest}`;
    const imageDigest = `sha256:${digest}`;
    const manifest = join(directory, "sandbox-offline.json");
    await writeFile(manifest, JSON.stringify({ image, imageDigest, files }));
    assert.deepEqual(await verifySandboxBundle(directory, manifest), { image, imageDigest });
    await writeFile(join(directory, "plugin/server.js"), "changed");
    await assert.rejects(verifySandboxBundle(directory, manifest), /plugin\/server.js/);
    await writeFile(join(directory, "plugin/server.js"), contents);
    await writeFile(join(directory, "image.oci.tar"), "changed");
    await assert.rejects(verifySandboxBundle(directory, manifest), /image\.oci\.tar/);
    await writeFile(manifest, JSON.stringify({ image: "alpine:latest", imageDigest, files }));
    await assert.rejects(verifySandboxBundle(directory, manifest), /image identity/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
