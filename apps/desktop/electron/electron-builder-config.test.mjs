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

  it("keeps the public artifact and protocol unchanged", async () => {
    const config = await readConfig("electron-builder.yml");
    assert.equal(config.extends, "./electron-builder.base.yml");
    assert.equal(config.appId, "com.differentai.openwork");
    assert.equal(config.productName, "Rocket");
    assert.equal(config.protocols[0].schemes[0], "openwork");
    assert.equal(config.artifactName, "openwork-${os}-${arch}-${version}.${ext}");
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
    assert.deepEqual(config.mac.target, [
      { target: "dmg", arch: ["arm64"] },
      { target: "zip", arch: ["arm64"] },
    ]);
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

  it("defines an enterprise flavor with the standard app identity and release provider", async () => {
    const config = await readConfig("electron-builder.enterprise.yml");
    assert.equal(config.extends, "./electron-builder.base.yml");
    assert.equal(config.appId, "com.differentai.openwork");
    assert.equal(config.productName, "OpenWork Enterprise");
    assert.equal(config.extraMetadata.openworkDistribution, "enterprise");
    assert.equal(config.protocols[0].schemes[0], "openwork");
    assert.equal(config.publish[0].provider, "github");
    assert.equal(config.publish[0].owner, "pf-mg");
    assert.equal(config.publish[0].repo, "rocket");
    assert.equal(config.publish[0].channel, "enterprise");
    assert.equal(
      config.artifactName,
      "openwork-enterprise-${os}-${arch}-${version}.${ext}",
    );
  });

  it("defines a Cloud flavor with its own artifacts and updater channel", async () => {
    const config = await readConfig("electron-builder.cloud.yml");
    assert.equal(config.extends, "./electron-builder.base.yml");
    assert.equal(config.appId, "com.differentai.openwork");
    assert.equal(config.productName, "OpenWork Cloud");
    assert.equal(config.extraMetadata.openworkDistribution, "cloud");
    assert.equal(config.protocols[0].schemes[0], "openwork");
    assert.equal(config.publish[0].channel, "cloud");
    assert.equal(
      config.artifactName,
      "openwork-cloud-${os}-${arch}-${version}.${ext}",
    );
  });
});
