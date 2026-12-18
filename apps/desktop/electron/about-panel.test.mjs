import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { buildAboutPanelOptions, ROCKET_HOMEPAGE_URL } from "./about-panel.mjs";
import { readDesktopPackageVersion, resolveDesktopAppVersion } from "./app-version.mjs";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageMetadata = JSON.parse(readFileSync(path.join(desktopDir, "package.json"), "utf8"));

test("native About panel uses the application identity and package version", () => {
  const options = buildAboutPanelOptions({
    appName: "Rocket",
    version: "1.0.0",
    iconPath: "/Applications/Rocket.app/icon.png",
    platform: "darwin",
    year: 2026,
  });

  assert.equal(options.applicationName, "Rocket");
  assert.equal(options.applicationVersion, "1.0.0");
  assert.equal(options.version, "1.0.0");
  assert.equal(options.copyright, "© 2026 Rocket contributors");
  assert.match(options.credits, /OpenWork \(MIT\)/);
  assert.equal(options.website, ROCKET_HOMEPAGE_URL);
  assert.equal("iconPath" in options, false);
});

test("native About panel includes the icon path on platforms that support it", () => {
  const options = buildAboutPanelOptions({
    appName: "Rocket - Dev",
    version: "1.0.0",
    iconPath: "C:\\Rocket\\icon.png",
    platform: "win32",
  });

  assert.equal(options.applicationName, "Rocket - Dev");
  assert.equal(options.iconPath, "C:\\Rocket\\icon.png");
});

test("desktop version resolves from package metadata when unpackaged", () => {
  assert.equal(readDesktopPackageVersion(), packageMetadata.version);
  assert.equal(
    resolveDesktopAppVersion({
      isPackaged: false,
      getVersion: () => "43.2.0",
    }),
    packageMetadata.version,
  );
  assert.equal(
    resolveDesktopAppVersion({
      isPackaged: true,
      getVersion: () => "1.0.0",
    }),
    "1.0.0",
  );
});
