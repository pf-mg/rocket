import { describe, expect, test } from "bun:test";
import { ROCKET_APP_DATA_DIR_NAME, resolveRocketPaths, rocketDefaultAppRoot } from "../index.mjs";

const win = () =>
  resolveRocketPaths({
    platform: "win32",
    env: { APPDATA: "C:\\Users\\Ana\\AppData\\Roaming", ProgramData: "C:\\ProgramData" },
    homeDir: "C:\\Users\\Ana",
    identity: "current",
    currentUserData: "C:\\Users\\Ana\\AppData\\Roaming\\com.differentai.openwork",
  });

const linux = () =>
  resolveRocketPaths({
    platform: "linux",
    env: {},
    homeDir: "/home/ana",
    identity: "current",
    currentUserData: "/home/ana/.config/Rocket",
  });

describe("resolveRocketPaths (identity current)", () => {
  test("deriva as pastas a partir de currentUserData", () => {
    const p = linux();
    expect(p.appRoot).toBe("/home/ana/.config/Rocket");
    expect(p.cacheRoot).toBe("/home/ana/.config/Rocket/cache");
    expect(p.engine).toEqual({
      config: "/home/ana/.config/Rocket/engine/config",
      data: "/home/ana/.config/Rocket/engine/data",
      state: "/home/ana/.config/Rocket/engine/state",
      cache: "/home/ana/.config/Rocket/cache/engine",
      db: "/home/ana/.config/Rocket/engine/opencode.db",
      managed: "/home/ana/.config/Rocket/engine/managed",
    });
    expect(p.serverState).toBe("/home/ana/.config/Rocket/server");
  });

  test("workspace() fica dentro de .rocket", () => {
    const w = linux().workspace("/work/proj");
    expect(w.dir).toBe("/work/proj/.rocket");
    expect(w.config).toBe("/work/proj/.rocket/config.json");
  });

  test("exige currentUserData absoluto e rejeita identity rocket por enquanto", () => {
    const base = { platform: "linux", env: {}, homeDir: "/home/ana" };
    expect(() => resolveRocketPaths({ ...base, identity: "current" })).toThrow();
    expect(() => resolveRocketPaths({ ...base, identity: "rocket", currentUserData: "/x" })).toThrow();
  });
});

describe("isRocketOwned", () => {
  test("no Windows ignora separador e maiúsculas", () => {
    const p = win();
    expect(p.isRocketOwned("c:/users/ana/appdata/roaming/COM.DIFFERENTAI.OPENWORK/engine/opencode.db")).toBe(true);
    expect(p.isRocketOwned("C:\\Users\\Ana\\AppData\\Roaming\\com.differentai.openwork\\")).toBe(true);
  });

  test("no Linux diferencia maiúsculas e não confunde prefixo irmão", () => {
    const p = linux();
    expect(p.isRocketOwned("/home/ana/.config/Rocket/engine")).toBe(true);
    expect(p.isRocketOwned("/home/ana/.config/rocket/engine")).toBe(false);
    expect(p.isRocketOwned("/home/ana/.config/Rocket-other")).toBe(false);
    expect(p.isRocketOwned("/home/ana/.config/Rocket/../opencode")).toBe(false);
  });

  test("caminho relativo ou vazio não é do Rocket", () => {
    expect(linux().isRocketOwned("engine")).toBe(false);
    expect(linux().isRocketOwned("")).toBe(false);
  });
});

describe("externalRoots", () => {
  test("Linux lista as Pastas_Externas do glossário", () => {
    const roots = linux().externalRoots();
    for (const r of [
      "/home/ana/.config/opencode",
      "/home/ana/.local/share/opencode",
      "/home/ana/.cache/opencode",
      "/home/ana/.local/state/opencode",
      "/home/ana/.opencode",
      "/home/ana/.config/openwork",
      "/home/ana/.openwork",
      "/home/ana/.claude",
      "/home/ana/.agents",
      "/etc/opencode",
    ]) {
      expect(roots).toContain(r);
    }
  });

  test("Windows inclui APPDATA e ProgramData, exceto o que é raiz do Rocket", () => {
    const roots = win().externalRoots();
    expect(roots).toContain("C:\\Users\\Ana\\AppData\\Roaming\\openwork");
    expect(roots).toContain("C:\\Users\\Ana\\AppData\\Roaming\\ai.opencode.desktop");
    expect(roots).toContain("C:\\ProgramData\\opencode");
    // userData atual (com.differentai.openwork) é o appRoot do Rocket na identidade current.
    expect(roots).not.toContain("C:\\Users\\Ana\\AppData\\Roaming\\com.differentai.openwork");
  });

  test("nenhuma raiz externa é do Rocket", () => {
    for (const p of [win(), linux()]) {
      for (const root of p.externalRoots()) expect(p.isRocketOwned(root)).toBe(false);
    }
  });
});

describe("rocketDefaultAppRoot", () => {
  test("usa a pasta de dados de aplicativo de cada plataforma com o nome único", () => {
    expect(rocketDefaultAppRoot({ platform: "win32", env: { APPDATA: "C:\\Users\\Ana\\AppData\\Roaming" }, homeDir: "C:\\Users\\Ana" }))
      .toBe(`C:\\Users\\Ana\\AppData\\Roaming\\${ROCKET_APP_DATA_DIR_NAME}`);
    expect(rocketDefaultAppRoot({ platform: "win32", env: {}, homeDir: "C:\\Users\\Ana" }))
      .toBe(`C:\\Users\\Ana\\AppData\\Roaming\\${ROCKET_APP_DATA_DIR_NAME}`);
    expect(rocketDefaultAppRoot({ platform: "darwin", env: {}, homeDir: "/Users/ana" }))
      .toBe(`/Users/ana/Library/Application Support/${ROCKET_APP_DATA_DIR_NAME}`);
    expect(rocketDefaultAppRoot({ platform: "linux", env: {}, homeDir: "/home/ana" }))
      .toBe(`/home/ana/.config/${ROCKET_APP_DATA_DIR_NAME}`);
    expect(rocketDefaultAppRoot({ platform: "linux", env: { XDG_CONFIG_HOME: "/xdg" }, homeDir: "/home/ana" }))
      .toBe(`/xdg/${ROCKET_APP_DATA_DIR_NAME}`);
  });

  test("ignora XDG_CONFIG_HOME relativo e nunca coincide com Pasta_Externa do OpenWork/OpenCode", () => {
    for (const platform of ["win32", "darwin", "linux"]) {
      const homeDir = platform === "win32" ? "C:\\Users\\Ana" : "/home/ana";
      const env = platform === "win32" ? { APPDATA: "relativo" } : { XDG_CONFIG_HOME: "relativo" };
      const root = rocketDefaultAppRoot({ platform, env, homeDir });
      const paths = resolveRocketPaths({ platform, env, homeDir, identity: "current", currentUserData: root });
      expect(paths.isRocketOwned(root)).toBe(true);
      for (const external of paths.externalRoots()) {
        expect(paths.isRocketOwned(external)).toBe(false);
        expect(external.toLowerCase().startsWith(root.toLowerCase())).toBe(false);
        expect(root.toLowerCase().startsWith(external.toLowerCase())).toBe(false);
      }
    }
  });
});

describe("bootstrap e sentinela do reset", () => {
  test("o bootstrap fica em rocketConfig e o sentinela numa pasta irmã do appRoot", () => {
    const p = linux();
    expect(p.desktopBootstrap).toBe("/home/ana/.config/Rocket/config/desktop-bootstrap.json");
    expect(p.resetSentinelDir).toBe("/home/ana/.config/Rocket-reset-pending");
    expect(p.isRocketOwned(p.desktopBootstrap)).toBe(true);
    expect(p.isRocketOwned(`${p.resetSentinelDir}/.nuke-pending.json`)).toBe(true);
    expect(p.isRocketOwned(p.appRoot + "-reset-pending-outro")).toBe(false);
  });

  test("o sentinela fica fora do appRoot e do cacheRoot, então sobrevive ao apagar do perfil", () => {
    for (const p of [linux(), win()]) {
      for (const root of [p.appRoot, p.cacheRoot]) {
        const rel = (a, b) => a.toLowerCase().startsWith(b.toLowerCase() + (p.appRoot.includes("\\") ? "\\" : "/"));
        expect(rel(p.resetSentinelDir, root)).toBe(false);
      }
      expect(p.isRocketOwned(p.resetSentinelDir)).toBe(true);
      for (const external of p.externalRoots()) {
        expect(p.isRocketOwned(external)).toBe(false);
      }
    }
  });
});