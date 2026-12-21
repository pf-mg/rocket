import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const dirname = path.dirname(fileURLToPath(import.meta.url));

async function readConfig(name) {
  return YAML.parse(await readFile(path.resolve(dirname, "..", name), "utf8"));
}

describe("Electron distribution configs", () => {
  it("uses a stable Linux desktop identity and ships integration icons", async () => {
    const packageMetadata = JSON.parse(
      await readFile(path.resolve(dirname, "..", "package.json"), "utf8"),
    );
    const config = await readConfig("electron-builder.base.yml");
    assert.equal(packageMetadata.desktopName, "com.differentai.openwork");
    assert.equal(config.npmRebuild, false);
    assert.deepEqual(config.files.at(-1), {
      from: ".electron-runtime/node_modules",
      to: "node_modules",
    });
    assert.equal(config.linux.syncDesktopName, true);
    assert.equal(config.linux.icon, "resources/icons/linux");
    assert.deepEqual(config.linux.extraResources[0], {
      from: "resources/icons/linux",
      to: "icons/linux",
      filter: ["*.png"],
    });
  });

  it("packages the Rocket installer as arm64 DMG and ZIP with inherited update metadata", async () => {
    const config = await readConfig("electron-builder.rocket-mac.yml");
    assert.equal(config.extends, "./electron-builder.base.yml");
    assert.equal(config.appId, "com.github.pf-mg.rocket");
    assert.equal(config.productName, "Rocket");
    assert.equal(config.artifactName, "Rocket-mac-arm64-${version}.${ext}");
    assert.equal(config.extraMetadata, undefined);
    assert.equal(config.publish, undefined);
    assert.equal(config.dmg.background, "background.png");
    assert.deepEqual(config.dmg.window, { width: 540, height: 300 });
    assert.deepEqual(config.dmg.contents, [
      { x: 130, y: 110 },
      { x: 410, y: 110, type: "link", path: "/Applications" },
    ]);
    assert.equal(config.dmg.writeUpdateInfo, false);
    assert.deepEqual(config.electronLanguages, ["en-US", "pt-BR", "pt_BR"]);
    assert.deepEqual(config.mac.target, [
      { target: "dmg", arch: ["arm64"] },
      { target: "zip", arch: ["arm64"] },
    ]);
    const base = await readConfig("electron-builder.base.yml");
    const sidecars = base.mac.extraResources.find((entry) => entry.to === "sidecars");
    assert.deepEqual(sidecars.filter, ["opencode", "versions.json"]);
    assert.equal(base.mac.extraResources.some((entry) => entry.to === "sandbox-offline"), false);
  });

  it("packages the Rocket Windows installer as unsigned x64 NSIS and MSI artifacts", async () => {
    const config = await readConfig("electron-builder.rocket-win.yml");
    assert.equal(config.extends, "./electron-builder.base.yml");
    assert.equal(config.appId, "com.github.pf-mg.rocket");
    assert.equal(config.productName, "Rocket");
    assert.equal(config.artifactName, "Rocket-win-x64-${version}.${ext}");
    assert.equal(config.extraMetadata, undefined);
    assert.equal(config.publish, undefined);
    assert.deepEqual(config.win.target, [
      { target: "nsis", arch: ["x64"] },
      { target: "msi", arch: ["x64"] },
    ]);
  });

});
