import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  readBundleIdentifierFromExecutable,
  resolveShipItDefaultsDomain,
} from "./shipit-domain.mjs";

function createFakeAppBundle(bundleIdentifier) {
  const root = mkdtempSync(path.join(os.tmpdir(), "rocket-shipit-"));
  const contents = path.join(root, "Rocket.app", "Contents");
  mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  writeFileSync(
    path.join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>${bundleIdentifier}</string>
</dict>
</plist>
`,
    "utf8",
  );
  return {
    root,
    execPath: path.join(contents, "MacOS", "Rocket"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("reads the bundle identifier from the installed app Info.plist", () => {
  const bundle = createFakeAppBundle("com.github.agnoldo.rocket");
  try {
    assert.equal(
      readBundleIdentifierFromExecutable(bundle.execPath),
      "com.github.agnoldo.rocket",
    );
    assert.equal(
      resolveShipItDefaultsDomain({ execPath: bundle.execPath }),
      "com.github.agnoldo.rocket.ShipIt",
    );
  } finally {
    bundle.cleanup();
  }
});

test("keeps the OpenWork ShipIt domain for OpenWork bundles and fallbacks", () => {
  const bundle = createFakeAppBundle("com.differentai.openwork");
  try {
    assert.equal(
      resolveShipItDefaultsDomain({ execPath: bundle.execPath }),
      "com.differentai.openwork.ShipIt",
    );
  } finally {
    bundle.cleanup();
  }
  assert.equal(
    resolveShipItDefaultsDomain({ execPath: "/missing/Contents/MacOS/Rocket" }),
    "com.differentai.openwork.ShipIt",
  );
});

test("ignores the Electron development bundle identifier", () => {
  const bundle = createFakeAppBundle("com.github.Electron");
  try {
    assert.equal(
      resolveShipItDefaultsDomain({ execPath: bundle.execPath }),
      "com.differentai.openwork.ShipIt",
    );
  } finally {
    bundle.cleanup();
  }
});
