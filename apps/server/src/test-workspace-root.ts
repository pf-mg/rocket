import { mkdir, mkdtemp } from "node:fs/promises";
import { join, relative, resolve, isAbsolute } from "node:path";
import { autonomyTempDirectories } from "./autonomy-policy.js";

/**
 * Base for test workspaces that must stay outside the OS temp directory.
 *
 * The autonomy policy authorizes the OS temp directory for every session
 * (`/tmp` on macOS and Linux, the user temp dir on Windows). A workspace created
 * under `os.tmpdir()` therefore sits inside an authorized folder on Windows and
 * Linux, and a test that expects a path in it to be "unauthorized" would
 * always see it allowed. The base lives under the package's ignored
 * `node_modules/.cache`.
 */
const BASE = resolve(import.meta.dir, "..", "node_modules", ".cache", "rocket-test-workspaces");

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!!rel && !rel.startsWith("..") && !isAbsolute(rel));
}

export async function mkdtempOutsideOsTemp(prefix: string): Promise<string> {
  const authorizedTemp = autonomyTempDirectories().find((dir) => isInside(BASE, dir));
  if (authorizedTemp) {
    throw new Error(`Test workspace base ${BASE} is inside the authorized temp directory ${authorizedTemp}`);
  }
  await mkdir(BASE, { recursive: true });
  return mkdtemp(join(BASE, prefix));
}
