import assert from "node:assert/strict";
import test from "node:test";

import { isReleaseAsset, validateManifest } from "./publish-electron-assets.mjs";

const rocketManifest = {
  version: "1.0.0",
  files: [
    { url: "Rocket-mac-arm64-1.0.0.zip", sha512: "zip-sha512", size: 100 },
    { url: "Rocket-mac-arm64-1.0.0.dmg", sha512: "dmg-sha512", size: 120 },
  ],
};

test("recognizes Rocket release assets and excludes updater manifests", () => {
  assert.equal(isReleaseAsset("/dist/Rocket-mac-arm64-1.0.0.dmg"), true);
  assert.equal(isReleaseAsset("/dist/Rocket-mac-arm64-1.0.0.zip"), true);
  assert.equal(isReleaseAsset("/dist/Rocket-mac-arm64-1.0.0.zip.blockmap"), true);
  assert.equal(isReleaseAsset("/dist/openwork-mac-arm64-1.0.0.zip"), true);
  assert.equal(isReleaseAsset("/dist/latest-mac.yml"), false);
  assert.equal(isReleaseAsset("/dist/unrelated.zip"), false);
});

test("accepts the Rocket latest-mac manifest with an arm64 zip", () => {
  assert.doesNotThrow(() => validateManifest("latest-mac.yml", rocketManifest));
});

test("requires a Rocket mac-arm64 zip in latest-mac.yml", () => {
  assert.throws(
    () => validateManifest("latest-mac.yml", {
      version: "1.0.0",
      files: [{ url: "Rocket-mac-arm64-1.0.0.dmg", sha512: "dmg-sha512" }],
    }),
    /missing the Rocket mac-arm64 zip artifact/,
  );
});

test("rejects mixed or non-mac Rocket manifests", () => {
  assert.throws(
    () => validateManifest("latest-mac.yml", {
      version: "1.0.0",
      files: [
        { url: "Rocket-mac-arm64-1.0.0.zip", sha512: "a" },
        { url: "openwork-mac-arm64-1.0.0.zip", sha512: "b" },
      ],
    }),
    /mixes Rocket and OpenWork artifacts/,
  );
  assert.throws(
    () => validateManifest("latest.yml", rocketManifest),
    /Rocket publishes latest-mac\.yml only/,
  );
  assert.throws(
    () => validateManifest("cloud-mac.yml", rocketManifest),
    /different desktop distribution/,
  );
});

test("keeps OpenWork public manifest validation unchanged", () => {
  assert.doesNotThrow(() => validateManifest("latest-mac.yml", {
    version: "0.18.0",
    files: [
      { url: "openwork-mac-arm64-0.18.0.zip", sha512: "a" },
      { url: "openwork-mac-x64-0.18.0.zip", sha512: "b" },
    ],
  }));
  assert.throws(
    () => validateManifest("latest-mac.yml", {
      version: "0.18.0",
      files: [{ url: "openwork-mac-arm64-0.18.0.zip", sha512: "a" }],
    }),
    /missing mac-x64 artifacts/,
  );
});
