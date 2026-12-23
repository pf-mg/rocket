import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveGlobalOpenCodeConfigPath } from "./mcp.js";
import { serverRocketPaths } from "./rocket-paths.js";
import { resolveOpencodeConfigFilePath } from "./server.js";

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("OpenCode config path resolution", () => {
  test("server global config path is the Rocket engine config, not OPENCODE_CONFIG_DIR or XDG_CONFIG_HOME", async () => {
    const root = await mkdtemp(join(tmpdir(), "openwork-opencode-config-path-"));
    const previous = {
      appRoot: process.env.ROCKET_APP_ROOT,
      opencodeConfigDir: process.env.OPENCODE_CONFIG_DIR,
      xdgConfigHome: process.env.XDG_CONFIG_HOME,
    };
    try {
      const opencodeConfigDir = join(root, "dev-opencode-config");
      await mkdir(opencodeConfigDir, { recursive: true });
      await writeFile(join(opencodeConfigDir, "opencode.json"), "{}", "utf8");
      process.env.ROCKET_APP_ROOT = join(root, "rocket");
      process.env.OPENCODE_CONFIG_DIR = opencodeConfigDir;
      process.env.XDG_CONFIG_HOME = join(root, "xdg");
      const resolved = resolveOpencodeConfigFilePath("global", join(root, "workspace"));
      expect(resolved).toBe(resolveGlobalOpenCodeConfigPath(serverRocketPaths()));
      expect(resolved.startsWith(join(root, "rocket"))).toBe(true);
      // Req 6.3/6.4: o escopo `project` nunca resolve para o workspace; cai na configuração global do Rocket.
      const workspaceRoot = join(root, "workspace");
      expect(resolveOpencodeConfigFilePath("project", workspaceRoot)).toBe(resolved);
      expect(resolveOpencodeConfigFilePath("project", workspaceRoot).startsWith(workspaceRoot)).toBe(false);
    } finally {
      restoreEnv("ROCKET_APP_ROOT", previous.appRoot);
      restoreEnv("OPENCODE_CONFIG_DIR", previous.opencodeConfigDir);
      restoreEnv("XDG_CONFIG_HOME", previous.xdgConfigHome);
      await rm(root, { recursive: true, force: true });
    }
  });
});