import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  diskLabel,
  diskLevel,
  diskLocations,
  measureDisks,
  probeDisk,
  simulatedFreeBytes,
  type DiskProbe,
} from "./disk-space.js";
import { startServer } from "./server.js";
import type { ServerConfig } from "./types.js";

const GB = 1_000_000_000;
const cleanups: Array<() => Promise<unknown> | unknown> = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function testConfig(): Promise<ServerConfig> {
  const root = await mkdtemp(join(tmpdir(), "rocket-disk-space-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  return {
    host: "127.0.0.1",
    port: 0,
    token: "disk-client-token",
    hostToken: "disk-host-token",
    configPath: join(root, "server.json"),
    approval: { mode: "auto", timeoutMs: 30000 },
    corsOrigins: ["*"],
    workspaces: [
      { id: "ws_local", name: "Local", path: workspace, preset: "starter", workspaceType: "local" },
      { id: "ws_remote", name: "Remote", path: "", preset: "remote", workspaceType: "remote" },
    ],
    authorizedRoots: [workspace],
    readOnly: false,
    startedAt: Date.now(),
    tokenSource: "generated",
    hostTokenSource: "generated",
    logFormat: "pretty",
    logRequests: false,
  } as ServerConfig;
}

describe("disk level", () => {
  test("uses fixed limits on regular disks", () => {
    expect(diskLevel(10 * GB, 1000 * GB)).toBe("ok");
    expect(diskLevel(9.9 * GB, 1000 * GB)).toBe("low");
    expect(diskLevel(1.9 * GB, 1000 * GB)).toBe("critical");
  });

  test("scales the limits down on small disks", () => {
    expect(diskLevel(4 * GB, 32 * GB)).toBe("ok");
    expect(diskLevel(3 * GB, 32 * GB)).toBe("low");
    expect(diskLevel(0.5 * GB, 32 * GB)).toBe("critical");
  });
});

test("names removable and secondary disks on each platform", () => {
  expect(diskLabel("D:\\Modelos", "win32")).toBe("D:");
  expect(diskLabel("\\\\servidor\\equipe\\pasta", "win32")).toBe("\\\\servidor\\equipe");
  expect(diskLabel("/Volumes/Dados/projeto", "darwin")).toBe("Dados");
  expect(diskLabel("/Users/ana/projeto", "darwin")).toBeNull();
  expect(diskLabel("/media/ana/Dados/projeto", "linux")).toBe("Dados");
  expect(diskLabel("/home/ana", "linux")).toBeNull();
});

describe("measuring", () => {
  const disks: Record<string, DiskProbe> = {
    "/Users/ana": { path: "/Users/ana", device: "1", freeBytes: 300 * GB, totalBytes: 1000 * GB },
    "/ollama": { path: "/Volumes/Modelos/ollama", device: "2", freeBytes: 5 * GB, totalBytes: 500 * GB },
    "/ws": { path: "/ws", device: "1", freeBytes: 300 * GB, totalBytes: 1000 * GB },
  };
  const probe = async (path: string) => disks[path] ?? null;

  test("groups locations by disk and reports each disk on its own", async () => {
    const report = await measureDisks([
      { path: "/Users/ana/app/data", use: "app", createdOnDemand: true },
      { path: "/ollama", use: "models" },
      { path: "/ws", use: "workspaces" },
      { path: "/gone", use: "workspaces" },
    ], { probe, platform: "darwin" });
    expect(report.simulated).toBe(false);
    expect(report.disks).toEqual([
      { id: "device-1", label: null, freeBytes: 300 * GB, totalBytes: 1000 * GB, level: "ok", uses: ["app", "workspaces"] },
      { id: "Modelos", label: "Modelos", freeBytes: 5 * GB, totalBytes: 500 * GB, level: "low", uses: ["models"] },
    ]);
  });

  test("simulates free space", async () => {
    const report = await measureDisks([{ path: "/ws", use: "workspaces" }], { probe, simulatedFree: GB });
    expect(report.simulated).toBe(true);
    expect(report.disks[0]).toMatchObject({ freeBytes: GB, level: "critical" });
  });

  test("only simulates in development", () => {
    expect(simulatedFreeBytes({ ROCKET_DEV_FREE_DISK_GB: "5" })).toBeNull();
    expect(simulatedFreeBytes({ OPENWORK_DEV_MODE: "1" })).toBeNull();
    expect(simulatedFreeBytes({ OPENWORK_DEV_MODE: "1", ROCKET_DEV_FREE_DISK_GB: "muito" })).toBeNull();
    expect(simulatedFreeBytes({ OPENWORK_DEV_MODE: "1", ROCKET_DEV_FREE_DISK_GB: "0" })).toBe(0);
    expect(simulatedFreeBytes({ OPENWORK_DEV_MODE: "1", ROCKET_DEV_FREE_DISK_GB: "5" })).toBe(5 * GB);
  });

  test("reads the real disk and ignores folders that do not exist", async () => {
    const disk = await probeDisk(tmpdir());
    expect(disk!.totalBytes).toBeGreaterThan(0);
    expect(disk!.freeBytes).toBeLessThanOrEqual(disk!.totalBytes);
    expect(await probeDisk(join(tmpdir(), "rocket-pasta-inexistente"))).toBeNull();
  });
});

test("covers app data, models and local workspaces, but not remote ones", async () => {
  const config = await testConfig();
  const locations = diskLocations(config, { OLLAMA_MODELS: "/discos/ollama" });
  expect(locations.some((entry) => entry.use === "app")).toBe(true);
  expect(locations).toContainEqual({ path: "/discos/ollama", use: "models" });
  expect(locations.filter((entry) => entry.use === "workspaces")).toHaveLength(2);
});

test("serves the report to signed-in clients without exposing paths", async () => {
  const config = await testConfig();
  const server = await startServer(config) as { port: number; stop: (force?: boolean) => unknown };
  cleanups.push(() => server.stop(true));
  const url = `http://127.0.0.1:${server.port}/system/disk-space`;

  expect((await fetch(url)).status).toBe(401);

  const response = await fetch(url, { headers: { Authorization: `Bearer ${config.token}` } });
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(JSON.parse(text).disks.length).toBeGreaterThan(0);
  expect(text).not.toContain(config.workspaces[0]!.path);
});
