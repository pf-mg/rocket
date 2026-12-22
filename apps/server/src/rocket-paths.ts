import { homedir } from "node:os";
import { resolve } from "node:path";
import { resolveRocketPaths, type RocketPaths } from "@openwork/paths";

export type { RocketPaths };

/**
 * Resolves `RocketPaths` (identity "rocket") for the server process. The
 * desktop shell passes the app root in `ROCKET_APP_ROOT`. Without it the root
 * is the Rocket default for the platform (`%APPDATA%\Rocket`, the macOS
 * Application Support folder or `$XDG_DATA_HOME/rocket`). It never falls back
 * to the OpenWork or OpenCode folders.
 *
 * Modules that derive paths take a `RocketPaths` argument; this helper only
 * supplies the default for entry points that do not receive one yet.
 */
export function serverRocketPaths(env: Record<string, string | undefined> = process.env): RocketPaths {
  const platform = process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux";
  const homeDir = homedir();
  const explicit = env.ROCKET_APP_ROOT?.trim();
  return resolveRocketPaths({ platform, env, homeDir, identity: "rocket", appRoot: explicit ? resolve(explicit) : undefined });
}
