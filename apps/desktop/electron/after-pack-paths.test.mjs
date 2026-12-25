import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import YAML from "yaml";

const require = createRequire(import.meta.url);
const { normalizeAsarEntryPath, isForeignPlatformPackage, foreignNativePaths, extraNativePaths, windowsSidecarsToRemove, writeMacUpdateConfig } = require("../scripts/electron-after-pack.cjs");

describe("after-pack asar entry paths", () => {
  it("normalizes Windows separators", () => {
    assert.equal(
      normalizeAsarEntryPath("\\node_modules\\@hono\\node-server\\package.json", "\\"),
      "/node_modules/@hono/node-server/package.json",
    );
  });

  it("leaves POSIX separators unchanged", () => {
    assert.equal(
      normalizeAsarEntryPath("/node_modules/@hono/node-server/package.json", "/"),
      "/node_modules/@hono/node-server/package.json",
    );
  });

  it("normalizes nested node_modules paths", () => {
    assert.equal(
      normalizeAsarEntryPath("\\node_modules\\a\\node_modules\\b\\package.json", "\\"),
      "/node_modules/a/node_modules/b/package.json",
    );
  });
});

describe("after-pack native binary pruning", () => {
  it("keeps packages for the packaged OS and architecture", () => {
    for (const name of ["sharp-win32-x64", "node-pty-win32-x64", "onnxruntime-node", "better-sqlite3"]) {
      assert.equal(isForeignPlatformPackage(name, "win32", "x64"), false, name);
    }
  });

  it("flags packages for other architectures or operating systems", () => {
    for (const name of ["sharp-win32-arm64", "node-pty-win32-arm64", "sharp-darwin-arm64", "sharp-libvips-linux-x64", "sharp-linuxmusl-x64"]) {
      assert.equal(isForeignPlatformPackage(name, "win32", "x64"), true, name);
    }
    assert.equal(isForeignPlatformPackage("sharp-linuxmusl-x64", "linux", "x64"), false);
  });

  it("lists foreign platform packages and onnxruntime binaries to remove", () => {
    const root = mkdtempSync(path.join(tmpdir(), "after-pack-prune-"));
    try {
      const dirs = [
        "@img/sharp-win32-arm64",
        "better-sqlite3",
        "onnxruntime-node/bin/napi-v3/win32/x64",
        "onnxruntime-node/bin/napi-v3/win32/arm64",
        "onnxruntime-node/bin/napi-v3/linux/x64",
        "onnxruntime-node/bin/napi-v3/darwin/arm64",
      ];
      for (const dir of dirs) mkdirSync(path.join(root, dir), { recursive: true });
      const removed = foreignNativePaths(root, "win32", "x64")
        .map((entry) => path.relative(root, entry).split(path.sep).join("/"))
        .sort();
      assert.deepEqual(removed, [
        "@img/sharp-win32-arm64",
        "onnxruntime-node/bin/napi-v3/darwin",
        "onnxruntime-node/bin/napi-v3/linux",
        "onnxruntime-node/bin/napi-v3/win32/arm64",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prunes foreign prebuilds and build sources from better-sqlite3", () => {
    const root = mkdtempSync(path.join(tmpdir(), "after-pack-extra-"));
    try {
      for (const file of [
        "better-sqlite3/prebuilds/darwin-arm64.node",
        "better-sqlite3/prebuilds/darwin-x64.node",
        "better-sqlite3/prebuilds/win32-x64.node",
        "better-sqlite3/prebuilds/linux-x64.node",
        "better-sqlite3/prebuilds/linuxmusl-x64.node",
        "better-sqlite3/deps/sqlite3/sqlite3.c",
        "better-sqlite3/src/binding.cpp",
      ]) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        require("node:fs").writeFileSync(path.join(root, file), "");
      }
      const removed = extraNativePaths(root, "darwin", "arm64")
        .map((entry) => path.relative(root, entry).split(path.sep).join("/"))
        .sort();
      assert.deepEqual(removed, [
        "better-sqlite3/deps",
        "better-sqlite3/prebuilds/darwin-x64.node",
        "better-sqlite3/prebuilds/linux-x64.node",
        "better-sqlite3/prebuilds/linuxmusl-x64.node",
        "better-sqlite3/prebuilds/win32-x64.node",
        "better-sqlite3/src",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns nothing when the unpacked folder does not exist", () => {
    assert.deepEqual(foreignNativePaths(path.join(tmpdir(), "does-not-exist-after-pack"), "win32", "x64"), []);
  });
});

describe("after-pack Windows sidecars", () => {
  it("drops the triple-named copies when the generic opencode.exe exists", () => {
    const entries = [
      "opencode.exe",
      "opencode-x86_64-pc-windows-msvc.exe",
      "opencode-aarch64-pc-windows-msvc.exe",
      "versions.json",
      "versions.json-x86_64-pc-windows-msvc.exe",
    ];
    assert.deepEqual(windowsSidecarsToRemove(entries).sort(), [
      "opencode-aarch64-pc-windows-msvc.exe",
      "opencode-x86_64-pc-windows-msvc.exe",
    ]);
  });

  it("keeps the triple-named binary when it is the only copy", () => {
    assert.deepEqual(windowsSidecarsToRemove(["opencode-x86_64-pc-windows-msvc.exe", "versions.json"]), []);
  });
});

describe("after-pack macOS update configuration", () => {
  function withApp(run) {
    const appOutDir = mkdtempSync(path.join(tmpdir(), "rocket-after-pack-"));
    const resources = path.join(appOutDir, "Rocket.app", "Contents", "Resources");
    mkdirSync(resources, { recursive: true });
    const context = {
      appOutDir,
      electronPlatformName: "darwin",
      packager: {
        appInfo: { productFilename: "Rocket", updaterCacheDirName: "rocket-updater" },
        config: { publish: [{ provider: "github", owner: "pf-mg", repo: "rocket" }] },
      },
    };
    try {
      run(context, path.join(resources, "app-update.yml"));
    } finally {
      rmSync(appOutDir, { recursive: true, force: true });
    }
  }

  it("writes app-update.yml for a --dir build", () => {
    withApp((context, configPath) => {
      writeMacUpdateConfig(context);
      assert.deepEqual(YAML.parse(readFileSync(configPath, "utf8")), {
        provider: "github",
        owner: "pf-mg",
        repo: "rocket",
        updaterCacheDirName: "rocket-updater",
      });
    });
  });

  it("keeps a file already written by electron-builder", () => {
    withApp((context, configPath) => {
      writeFileSync(configPath, "provider: generic\n");
      writeMacUpdateConfig(context);
      assert.equal(readFileSync(configPath, "utf8"), "provider: generic\n");
    });
  });

  it("fails when there is no publish configuration", () => {
    withApp((context) => {
      context.packager.config.publish = undefined;
      assert.throws(() => writeMacUpdateConfig(context), /app-update\.yml/);
    });
  });
});
