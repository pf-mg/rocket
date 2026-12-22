import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { ROCKET_APP_DATA_DIR_NAME } from "@openwork/paths";
import { serverRocketPaths } from "./rocket-paths.js";

describe("serverRocketPaths", () => {
  test("usa ROCKET_APP_ROOT quando o desktop o informa", () => {
    const root = resolve(join(homedir(), "rocket-test-root"));
    expect(serverRocketPaths({ ROCKET_APP_ROOT: root }).appRoot).toBe(root);
  });

  test("sem ROCKET_APP_ROOT usa o padrão do Rocket e ignora as pastas do OpenWork", () => {
    const external = resolve(join(homedir(), "somewhere", "openwork"));
    const paths = serverRocketPaths({
      OPENWORK_SERVER_CONFIG: join(external, "server.json"),
      XDG_CONFIG_HOME: undefined,
    });
    expect(paths.appRoot.toLowerCase().endsWith(ROCKET_APP_DATA_DIR_NAME.toLowerCase())).toBe(true);
    expect(paths.appRoot.startsWith(external)).toBe(false);
    expect(paths.isRocketOwned(paths.engine.config)).toBe(true);
    for (const root of paths.externalRoots()) {
      expect(paths.isRocketOwned(root)).toBe(false);
    }
  });
});
