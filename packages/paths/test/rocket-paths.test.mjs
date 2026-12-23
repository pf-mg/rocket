import { describe, expect, test } from "bun:test";
import { ROCKET_APP_DATA_DIR_NAME, resolveRocketPaths, rocketDefaultAppRoot } from "../index.mjs";

const winEnv = {
  APPDATA: "C:\\Users\\Ana\\AppData\\Roaming",
  LOCALAPPDATA: "C:\\Users\\Ana\\AppData\\Local",
  ProgramData: "C:\\ProgramData",
};

const win = () =>
  resolveRocketPaths({ platform: "win32", env: winEnv, homeDir: "C:\\Users\\Ana", identity: "rocket" });

const mac = () => resolveRocketPaths({ platform: "darwin", env: {}, homeDir: "/Users/ana", identity: "rocket" });

const linux = (env = {}) => resolveRocketPaths({ platform: "linux", env, homeDir: "/home/ana", identity: "rocket" });

describe("resolveRocketPaths (identity rocket)", () => {
  test("Windows: appRoot em %APPDATA%\\Rocket e cacheRoot em %LOCALAPPDATA%\\Rocket\\cache", () => {
    const p = win();
    expect(p.appRoot).toBe("C:\\Users\\Ana\\AppData\\Roaming\\Rocket");
    expect(p.cacheRoot).toBe("C:\\Users\\Ana\\AppData\\Local\\Rocket\\cache");
    expect(p.electronUserData).toBe("C:\\Users\\Ana\\AppData\\Roaming\\Rocket\\electron");
    expect(p.serverState).toBe("C:\\Users\\Ana\\AppData\\Roaming\\Rocket\\server");
    expect(p.rocketConfig).toBe("C:\\Users\\Ana\\AppData\\Roaming\\Rocket\\config");
    expect(p.engine.db).toBe("C:\\Users\\Ana\\AppData\\Roaming\\Rocket\\engine\\opencode.db");
    expect(p.engine.cache).toBe("C:\\Users\\Ana\\AppData\\Local\\Rocket\\cache\\engine");
  });

  test("Windows sem APPDATA e LOCALAPPDATA usa AppData sob a pasta pessoal", () => {
    const p = resolveRocketPaths({ platform: "win32", env: {}, homeDir: "C:\\Users\\Ana", identity: "rocket" });
    expect(p.appRoot).toBe("C:\\Users\\Ana\\AppData\\Roaming\\Rocket");
    expect(p.cacheRoot).toBe("C:\\Users\\Ana\\AppData\\Local\\Rocket\\cache");
  });

  test("macOS usa Application Support e Caches", () => {
    const p = mac();
    expect(p.appRoot).toBe("/Users/ana/Library/Application Support/Rocket");
    expect(p.cacheRoot).toBe("/Users/ana/Library/Caches/Rocket");
  });

  test("Linux usa os XDG_* originais e, sem eles, ~/.local/share e ~/.cache", () => {
    const plain = linux();
    expect(plain.appRoot).toBe("/home/ana/.local/share/rocket");
    expect(plain.cacheRoot).toBe("/home/ana/.cache/rocket");
    expect(plain.engine).toEqual({
      config: "/home/ana/.local/share/rocket/engine/config",
      data: "/home/ana/.local/share/rocket/engine/data",
      state: "/home/ana/.local/share/rocket/engine/state",
      cache: "/home/ana/.cache/rocket/engine",
      db: "/home/ana/.local/share/rocket/engine/opencode.db",
      managed: "/home/ana/.local/share/rocket/engine/managed",
    });
    const xdg = linux({ XDG_DATA_HOME: "/xdg/data", XDG_CACHE_HOME: "/xdg/cache" });
    expect(xdg.appRoot).toBe("/xdg/data/rocket");
    expect(xdg.cacheRoot).toBe("/xdg/cache/rocket");
    const relative = linux({ XDG_DATA_HOME: "relativo", XDG_CACHE_HOME: "relativo" });
    expect(relative.appRoot).toBe("/home/ana/.local/share/rocket");
  });

  test("appRoot explícito vale para tudo e vira cache e electron internos", () => {
    const p = resolveRocketPaths({ platform: "linux", env: {}, homeDir: "/home/ana", identity: "rocket", appRoot: "/tmp/perfil" });
    expect(p.appRoot).toBe("/tmp/perfil");
    expect(p.cacheRoot).toBe("/tmp/perfil/cache");
    expect(p.electronUserData).toBe("/tmp/perfil/electron");
    expect(p.engine.cache).toBe("/tmp/perfil/cache/engine");
  });

  test("workspace() fica dentro de .rocket", () => {
    const w = linux().workspace("/work/proj");
    expect(w.dir).toBe("/work/proj/.rocket");
    expect(w.config).toBe("/work/proj/.rocket/config.json");
    expect(w.skills).toBe("/work/proj/.rocket/skills");
    for (const value of Object.values(w)) expect(value.startsWith("/work/proj/.rocket")).toBe(true);
  });

  test("rejeita identity diferente de rocket, homeDir relativo e appRoot relativo", () => {
    const base = { platform: "linux", env: {}, homeDir: "/home/ana" };
    expect(() => resolveRocketPaths({ ...base, identity: "current", currentUserData: "/x" })).toThrow();
    expect(() => resolveRocketPaths({ ...base, identity: "rocket", homeDir: "casa" })).toThrow();
    expect(() => resolveRocketPaths({ ...base, identity: "rocket", appRoot: "relativo" })).toThrow();
  });
});

describe("isRocketOwned", () => {
  test("no Windows ignora separador e maiúsculas, nas duas raízes", () => {
    const p = win();
    expect(p.isRocketOwned("c:/users/ana/appdata/roaming/ROCKET/engine/opencode.db")).toBe(true);
    expect(p.isRocketOwned("C:\\Users\\Ana\\AppData\\Local\\Rocket\\cache\\")).toBe(true);
  });

  test("no Windows as pastas do OpenWork e do OpenCode não são do Rocket", () => {
    const p = win();
    expect(p.isRocketOwned("C:\\Users\\Ana\\AppData\\Roaming\\com.differentai.openwork")).toBe(false);
    expect(p.isRocketOwned("C:\\Users\\Ana\\AppData\\Roaming\\openwork")).toBe(false);
    expect(p.isRocketOwned("C:\\Users\\Ana\\.config\\opencode")).toBe(false);
  });

  test("no Linux diferencia maiúsculas e não confunde prefixo irmão", () => {
    const p = linux();
    expect(p.isRocketOwned("/home/ana/.local/share/rocket/engine")).toBe(true);
    expect(p.isRocketOwned("/home/ana/.local/share/Rocket/engine")).toBe(false);
    expect(p.isRocketOwned("/home/ana/.local/share/rocket-other")).toBe(false);
    expect(p.isRocketOwned("/home/ana/.local/share/rocket/../opencode")).toBe(false);
  });

  test("caminho relativo ou vazio não é do Rocket", () => {
    expect(linux().isRocketOwned("engine")).toBe(false);
    expect(linux().isRocketOwned("")).toBe(false);
  });
});

describe("externalRoots", () => {
  test("Linux lista as Pastas_Externas e as Pastas_Legadas", () => {
    const roots = linux().externalRoots();
    for (const r of [
      "/home/ana/.config/opencode",
      "/home/ana/.local/share/opencode",
      "/home/ana/.cache/opencode",
      "/home/ana/.local/state/opencode",
      "/home/ana/.opencode",
      "/home/ana/.config/openwork",
      "/home/ana/.config/com.differentai.openwork",
      "/home/ana/.openwork",
      "/home/ana/.claude",
      "/home/ana/.agents",
      "/etc/opencode",
    ]) {
      expect(roots).toContain(r);
    }
  });

  test("Windows lista as pastas legadas do OpenWork, que não são mais do Rocket", () => {
    const roots = win().externalRoots();
    expect(roots).toContain("C:\\Users\\Ana\\AppData\\Roaming\\com.differentai.openwork");
    expect(roots).toContain("C:\\Users\\Ana\\AppData\\Roaming\\openwork");
    expect(roots).toContain("C:\\Users\\Ana\\AppData\\Roaming\\ai.opencode.desktop");
    expect(roots).toContain("C:\\ProgramData\\opencode");
  });

  test("nenhuma raiz externa é do Rocket", () => {
    for (const p of [win(), mac(), linux()]) {
      for (const root of p.externalRoots()) expect(p.isRocketOwned(root)).toBe(false);
    }
  });
});

describe("rocketDefaultAppRoot", () => {
  test("usa a raiz de cada plataforma com o nome único", () => {
    expect(rocketDefaultAppRoot({ platform: "win32", env: winEnv, homeDir: "C:\\Users\\Ana" }))
      .toBe(`C:\\Users\\Ana\\AppData\\Roaming\\${ROCKET_APP_DATA_DIR_NAME}`);
    expect(rocketDefaultAppRoot({ platform: "darwin", env: {}, homeDir: "/Users/ana" }))
      .toBe(`/Users/ana/Library/Application Support/${ROCKET_APP_DATA_DIR_NAME}`);
    expect(rocketDefaultAppRoot({ platform: "linux", env: {}, homeDir: "/home/ana" }))
      .toBe(`/home/ana/.local/share/${ROCKET_APP_DATA_DIR_NAME.toLowerCase()}`);
  });

  test("nunca coincide com Pasta_Externa do OpenWork/OpenCode, mesmo com variáveis relativas", () => {
    for (const platform of ["win32", "darwin", "linux"]) {
      const homeDir = platform === "win32" ? "C:\\Users\\Ana" : "/home/ana";
      const env = { APPDATA: "relativo", XDG_DATA_HOME: "relativo", XDG_CONFIG_HOME: "relativo" };
      const paths = resolveRocketPaths({ platform, env, homeDir, identity: "rocket" });
      expect(paths.appRoot).toBe(rocketDefaultAppRoot({ platform, env, homeDir }));
      for (const external of paths.externalRoots()) {
        expect(paths.isRocketOwned(external)).toBe(false);
        expect(external.toLowerCase().startsWith(paths.appRoot.toLowerCase())).toBe(false);
        expect(paths.appRoot.toLowerCase().startsWith(external.toLowerCase())).toBe(false);
      }
    }
  });
});

describe("bootstrap e sentinela do reset", () => {
  test("o bootstrap fica em rocketConfig e o sentinela numa pasta irmã do appRoot", () => {
    const p = linux();
    expect(p.desktopBootstrap).toBe("/home/ana/.local/share/rocket/config/desktop-bootstrap.json");
    expect(p.resetSentinelDir).toBe("/home/ana/.local/share/rocket-reset-pending");
    expect(p.isRocketOwned(p.desktopBootstrap)).toBe(true);
    expect(p.isRocketOwned(`${p.resetSentinelDir}/.nuke-pending.json`)).toBe(true);
    expect(p.isRocketOwned(p.appRoot + "-reset-pending-outro")).toBe(false);
  });

  test("o sentinela fica fora do appRoot e do cacheRoot, então sobrevive ao apagar do perfil", () => {
    for (const p of [linux(), win(), mac()]) {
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
