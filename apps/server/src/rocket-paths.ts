import { homedir } from "node:os";
import { resolve } from "node:path";
import { resolveRocketPaths, rocketDefaultAppRoot, type RocketPaths } from "@openwork/paths";

export type { RocketPaths };

/**
 * Resolves `RocketPaths` for the server process. The desktop shell passes the
 * app root in `ROCKET_APP_ROOT`. Without it the root is the Rocket default
 * (`rocketDefaultAppRoot` in `@openwork/paths`): the user's application data
 * folder for the platform plus the single `ROCKET_APP_DATA_DIR_NAME`. It never
 * falls back to the OpenWork or OpenCode folders.
 *
 * Modules that derive paths take a `RocketPaths` argument; this helper only
 * supplies the default for entry points that do not receive one yet.
 */
export function serverRocketPaths(env: Record<string, string | undefined> = process.env): RocketPaths {
  const platform = process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux";
  const homeDir = homedir();
  const explicit = env.ROCKET_APP_ROOT?.trim();
  const currentUserData = explicit ? resolve(explicit) : rocketDefaultAppRoot({ platform, env, homeDir });
  return resolveRocketPaths({ platform, env, homeDir, identity: "current", currentUserData });
}
