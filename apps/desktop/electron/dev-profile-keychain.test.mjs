import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readlink, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { exposeMacLoginKeychain, realUserHomeDir } from "./dev-profile-keychain.mjs";

async function temporaryRoot(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "openwork-keychain-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

describe("dev profile macOS keychain", () => {
  it("links the real Keychains directory into the isolated home", async (t) => {
    const root = await temporaryRoot(t);
    const realHomeDir = path.join(root, "real");
    const homeDir = path.join(root, "isolated");
    await mkdir(path.join(realHomeDir, "Library", "Keychains"), { recursive: true });
    await mkdir(homeDir, { recursive: true });

    const linked = await exposeMacLoginKeychain({ homeDir, platform: "darwin", realHomeDir });

    assert.equal(linked, path.join(homeDir, "Library", "Keychains"));
    assert.equal(await readlink(linked), path.join(realHomeDir, "Library", "Keychains"));
  });

  it("is idempotent across repeated environment builds", async (t) => {
    const root = await temporaryRoot(t);
    const realHomeDir = path.join(root, "real");
    const homeDir = path.join(root, "isolated");
    await mkdir(path.join(realHomeDir, "Library", "Keychains"), { recursive: true });
    await mkdir(homeDir, { recursive: true });

    const first = await exposeMacLoginKeychain({ homeDir, platform: "darwin", realHomeDir });
    const second = await exposeMacLoginKeychain({ homeDir, platform: "darwin", realHomeDir });

    assert.equal(first, second);
    assert.equal(await readlink(second), path.join(realHomeDir, "Library", "Keychains"));
  });

  it("does nothing outside macOS", async (t) => {
    const root = await temporaryRoot(t);
    const realHomeDir = path.join(root, "real");
    const homeDir = path.join(root, "isolated");
    await mkdir(path.join(realHomeDir, "Library", "Keychains"), { recursive: true });

    assert.equal(await exposeMacLoginKeychain({ homeDir, platform: "linux", realHomeDir }), null);
  });

  it("does nothing when the real Keychains directory is absent", async (t) => {
    const root = await temporaryRoot(t);
    const homeDir = path.join(root, "isolated");
    await mkdir(homeDir, { recursive: true });

    assert.equal(await exposeMacLoginKeychain({ homeDir, platform: "darwin", realHomeDir: path.join(root, "real") }), null);
  });

  it("falls back to the HOME-based lookup when userInfo fails", () => {
    assert.equal(
      realUserHomeDir({
        userInfo: () => {
          throw new Error("no passwd entry");
        },
        homedir: () => "/fallback/home",
      }),
      "/fallback/home",
    );
  });
});
