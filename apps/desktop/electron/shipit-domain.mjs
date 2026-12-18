import { readFileSync } from "node:fs";
import path from "node:path";

export const DEFAULT_SHIP_IT_BUNDLE_IDENTIFIER = "com.differentai.openwork";
const DEV_ELECTRON_BUNDLE_IDENTIFIER_PREFIX = "com.github.Electron";

export function readBundleIdentifierFromExecutable(
  execPath,
  readTextFile = (targetPath) => readFileSync(targetPath, "utf8"),
) {
  const normalized = String(execPath ?? "").trim();
  if (!normalized) return null;
  const contentsDir = path.dirname(path.dirname(normalized));
  const plistPath = path.join(contentsDir, "Info.plist");
  try {
    const plist = readTextFile(plistPath);
    const match = String(plist).match(
      /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>\s*([^<]+?)\s*<\/string>/,
    );
    return match?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Squirrel.Mac stores its settings and cache under `<bundle id>.ShipIt`.
 * Resolve the installed bundle identifier from the running executable so the
 * Rocket build (`com.github.agnoldo.rocket`) and OpenWork builds each get
 * their own domain instead of sharing a hardcoded one.
 */
export function resolveShipItDefaultsDomain({
  execPath = process.execPath,
  fallbackBundleIdentifier = DEFAULT_SHIP_IT_BUNDLE_IDENTIFIER,
  readTextFile,
} = {}) {
  const detected = readBundleIdentifierFromExecutable(execPath, readTextFile);
  const bundleIdentifier =
    detected && !detected.startsWith(DEV_ELECTRON_BUNDLE_IDENTIFIER_PREFIX)
      ? detected
      : fallbackBundleIdentifier;
  return `${bundleIdentifier}.ShipIt`;
}
