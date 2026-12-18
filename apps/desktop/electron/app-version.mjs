import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP_PACKAGE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "package.json",
);

let cachedPackageVersion = null;

export function readDesktopPackageVersion() {
  if (cachedPackageVersion !== null) return cachedPackageVersion;
  try {
    const parsed = JSON.parse(readFileSync(DESKTOP_PACKAGE_PATH, "utf8"));
    const version = typeof parsed?.version === "string" ? parsed.version.trim() : "";
    cachedPackageVersion = version || "0.0.0";
  } catch {
    cachedPackageVersion = "0.0.0";
  }
  return cachedPackageVersion;
}

/**
 * Resolve the desktop app version. In unpackaged development runs Electron's
 * app.getVersion() returns the Electron framework version, so read the desktop
 * package metadata instead.
 */
export function resolveDesktopAppVersion(app, packageMetadata = null) {
  const packageVersion = (() => {
    if (typeof packageMetadata?.version === "string" && packageMetadata.version.trim()) {
      return packageMetadata.version.trim();
    }
    return readDesktopPackageVersion();
  })();
  if (app?.isPackaged) {
    const packagedVersion = typeof app.getVersion === "function"
      ? String(app.getVersion() ?? "").trim()
      : "";
    return packagedVersion || packageVersion;
  }
  return packageVersion;
}
