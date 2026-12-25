import { constants } from "node:fs";
import { access, realpath, stat, statfs } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { runtimeStorageDir } from "./runtime-db.js";
import type { ServerConfig } from "./types.js";
import { ragStorageDir } from "./workspace-rag/config.js";

const GB = 1_000_000_000;

/** Below this the person is warned; on small disks, below 10% of the disk. */
export const LOW_DISK_BYTES = 10 * GB;
/** Below this the warning becomes urgent; on small disks, below 2% of the disk. */
export const CRITICAL_DISK_BYTES = 2 * GB;

const PROBE_TIMEOUT_MS = 2_000;
// A dead network share can block a filesystem call indefinitely, and each one
// holds a libuv thread that the rest of the server needs.
const MAX_STUCK_PROBES = 2;

export type DiskLevel = "ok" | "low" | "critical";
export type DiskUse = "app" | "models" | "workspaces";

export type DiskSpace = {
  /** Stable while the disk stays mounted; used to avoid repeating a warning. */
  id: string;
  /** Drive letter or volume name; null for the system disk. */
  label: string | null;
  freeBytes: number;
  totalBytes: number;
  level: DiskLevel;
  uses: DiskUse[];
};

export type DiskSpaceReport = { disks: DiskSpace[]; simulated: boolean };

export type DiskLocation = {
  path: string;
  use: DiskUse;
  /** The folder is created on demand: measure the closest folder that exists. */
  createdOnDemand?: boolean;
};

export type DiskProbe = {
  /** Where the folder really is, after following links. */
  path: string;
  device: string;
  freeBytes: number;
  totalBytes: number;
};
export type ProbeDisk = (path: string) => Promise<DiskProbe | null>;

export function diskLevel(freeBytes: number, totalBytes: number): DiskLevel {
  if (freeBytes < Math.min(CRITICAL_DISK_BYTES, totalBytes * 0.02)) return "critical";
  if (freeBytes < Math.min(LOW_DISK_BYTES, totalBytes * 0.1)) return "low";
  return "ok";
}

export function diskLabel(path: string, platform: NodeJS.Platform = process.platform): string | null {
  if (platform === "win32") {
    const drive = /^(?:\\\\\?\\)?([a-z]:)/i.exec(path);
    if (drive) return drive[1].toUpperCase();
    const share = /^\\\\([^\\?]+\\[^\\]+)/.exec(path);
    return share ? `\\\\${share[1]}` : null;
  }
  const mount = platform === "darwin"
    ? /^\/Volumes\/([^/]+)/.exec(path)
    : /^\/(?:run\/media\/[^/]+|media\/[^/]+|mnt)\/([^/]+)/.exec(path);
  return mount ? mount[1] : null;
}

/** Free space to simulate, in GB. Only honored by development builds. */
export function simulatedFreeBytes(env: Record<string, string | undefined> = process.env): number | null {
  if (env.OPENWORK_DEV_MODE !== "1") return null;
  const raw = env.ROCKET_DEV_FREE_DISK_GB?.trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value * GB : null;
}

async function readDisk(path: string): Promise<DiskProbe | null> {
  try {
    const resolved = await realpath(path);
    const info = await stat(resolved);
    const usage = await statfs(resolved);
    const totalBytes = usage.blocks * usage.bsize;
    // Virtual and some network filesystems report no size at all.
    if (!(totalBytes > 0)) return null;
    const freeBytes = usage.bavail * usage.bsize;
    if (freeBytes === 0) {
      // Read-only media (a mounted image) is always "full" and never fills up.
      const readOnly = await access(resolved, constants.W_OK).then(
        () => false,
        (error: NodeJS.ErrnoException) => error.code === "EROFS",
      );
      if (readOnly) return null;
    }
    return { path: resolved, device: String(info.dev), freeBytes, totalBytes };
  } catch {
    return null;
  }
}

const pendingProbes = new Map<string, Promise<DiskProbe | null>>();

/** Reads a disk without letting an unreachable one hold up the report. */
export const probeDisk: ProbeDisk = async (path) => {
  let probe = pendingProbes.get(path);
  if (!probe) {
    if (pendingProbes.size >= MAX_STUCK_PROBES) return null;
    probe = readDisk(path).finally(() => pendingProbes.delete(path));
    pendingProbes.set(path, probe);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([probe, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

async function probeLocation(location: DiskLocation, probe: ProbeDisk): Promise<DiskProbe | null> {
  let path = location.path;
  for (;;) {
    const disk = await probe(path);
    if (disk) return disk;
    const parent = dirname(path);
    if (!location.createdOnDemand || parent === path) return null;
    path = parent;
  }
}

/** Measures each location one at a time and groups them by the disk they are on. */
export async function measureDisks(
  locations: DiskLocation[],
  options: { probe?: ProbeDisk; simulatedFree?: number | null; platform?: NodeJS.Platform } = {},
): Promise<DiskSpaceReport> {
  const simulatedFree = options.simulatedFree ?? null;
  const disks = new Map<string, DiskSpace>();
  for (const location of locations) {
    const found = await probeLocation(location, options.probe ?? probeDisk);
    if (!found) continue;
    const { device, totalBytes } = found;
    const existing = disks.get(device);
    if (existing) {
      if (!existing.uses.includes(location.use)) existing.uses.push(location.use);
      continue;
    }
    const label = diskLabel(found.path, options.platform);
    const freeBytes = simulatedFree === null ? found.freeBytes : Math.min(simulatedFree, totalBytes);
    disks.set(device, {
      id: label ?? `device-${device}`,
      label,
      freeBytes,
      totalBytes,
      level: diskLevel(freeBytes, totalBytes),
      uses: [location.use],
    });
  }
  return { disks: [...disks.values()], simulated: simulatedFree !== null };
}

function ollamaModelDirs(env: Record<string, string | undefined>): string[] {
  const configured = env.OLLAMA_MODELS?.trim();
  if (configured) return [configured];
  const dirs = [join(homedir(), ".ollama", "models")];
  // The Linux installer runs Ollama as its own user.
  if (process.platform === "linux") dirs.push("/usr/share/ollama/.ollama/models");
  return dirs;
}

/** The places Rocket, its search index and local models write to on this computer. */
export function diskLocations(
  config: ServerConfig,
  env: Record<string, string | undefined> = process.env,
): DiskLocation[] {
  const storageDir = runtimeStorageDir(config);
  const locations: DiskLocation[] = [
    { path: storageDir, use: "app", createdOnDemand: true },
    // Embedding models downloaded for the search index.
    { path: join(storageDir, "rag-models"), use: "models", createdOnDemand: true },
    ...ollamaModelDirs(env).map((path): DiskLocation => ({ path, use: "models" })),
  ];
  // Workspaces last: they are the ones that may sit on an unreachable share.
  for (const workspace of config.workspaces) {
    if (workspace.workspaceType === "remote" || !workspace.path?.trim()) continue;
    locations.push({ path: workspace.path, use: "workspaces" });
    locations.push({ path: ragStorageDir(workspace.path), use: "workspaces" });
  }
  return locations;
}

export async function readDiskSpace(config: ServerConfig): Promise<DiskSpaceReport> {
  return measureDisks(diskLocations(config), { simulatedFree: simulatedFreeBytes() });
}
