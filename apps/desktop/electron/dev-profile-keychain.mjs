// Dev profiles give the engine an isolated HOME so its state cannot touch the
// developer's real configuration. macOS resolves the login keychain through
// HOME, so children started from that profile (notably the system Chrome that
// agents launch with `--headless --print-to-pdf`) find no default keychain.
// SecurityAgent then shows "Keys Not Found ... Reset to Defaults" for the
// "Chrome Safe Storage" item and blocks the request.
//
// Expose the real Keychains directory inside the isolated home. The dev profile
// is a state-isolation convenience, not a security boundary: the same user can
// already read that directory by absolute path.
import { existsSync } from "node:fs";
import { mkdir, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export function realUserHomeDir({ userInfo = () => os.userInfo(), homedir = () => os.homedir() } = {}) {
  try {
    const home = userInfo()?.homedir;
    if (typeof home === "string" && home.trim()) return home;
  } catch {
    // Fall through to the HOME-based lookup.
  }
  return homedir();
}

export async function exposeMacLoginKeychain({
  homeDir,
  platform = process.platform,
  realHomeDir = realUserHomeDir(),
  exists = existsSync,
  makeDirectory = (directory) => mkdir(directory, { recursive: true }),
  makeSymlink = (target, linkPath) => symlink(target, linkPath, "dir"),
} = {}) {
  if (platform !== "darwin" || typeof homeDir !== "string" || !homeDir.trim()) return null;

  const target = path.join(realHomeDir, "Library", "Keychains");
  if (!exists(target)) return null;

  const linkPath = path.join(homeDir, "Library", "Keychains");
  if (exists(linkPath)) return linkPath;

  await makeDirectory(path.dirname(linkPath));
  try {
    await makeSymlink(target, linkPath);
  } catch (error) {
    // A concurrent call or a stale dangling link is harmless: the lookup below
    // is what actually matters to macOS.
    if (error?.code !== "EEXIST") throw error;
  }
  return linkPath;
}
