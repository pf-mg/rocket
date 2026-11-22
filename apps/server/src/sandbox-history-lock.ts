import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, readlink, rename, rm, symlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const recordDirectory = /^\.sandbox-run-[A-Za-z0-9]+$/;
export const supervisorEngineFile = "supervisor-engine.json";
export class SandboxHistoryBusyError extends Error {}

export function validPid(pid: unknown): pid is number {
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 1 && pid <= 2_147_483_647;
}

export function isGone(pid: unknown): boolean {
  if (!validPid(pid)) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

async function lockStat(path: string) {
  return lstat(path).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

async function readRecord(path: string) {
  const stat = await lockStat(path);
  if (!stat) return null;
  if (!stat.isFile()) throw new Error("Invalid sandbox history owner record");
  const record = JSON.parse(await readFile(path, "utf8"));
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Invalid sandbox history owner record");
  return record;
}

async function requireLegacyProcessesGone(state: string, owner: Awaited<ReturnType<typeof readRecord>>) {
  const launch = await readRecord(join(state, supervisorEngineFile));
  if ([owner?.ownerPid, owner?.enginePid, owner?.supervisorPid, owner?.creatorPid, launch?.supervisorPid, launch?.enginePid]
    .some(pid => validPid(pid) && !isGone(pid))) {
    throw new Error("Sandbox history is locked by a recorded process");
  }
}

async function bootId() {
  if (process.platform === "linux") return (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
  if (process.platform === "darwin") return (await promisify(execFile)("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], { timeout: 5000 })).stdout.trim();
  throw new Error("Persistent sandbox requires a supported host boot identity");
}

export async function sandboxLockState(lock: string) {
  if (!(await lstat(lock)).isSymbolicLink()) return lock;
  const target = await readlink(lock);
  if (!recordDirectory.test(target)) throw new Error("Invalid sandbox history lock target");
  const state = join(dirname(lock), target);
  if (!(await lstat(state)).isDirectory()) throw new Error("Invalid sandbox history lock state");
  return state;
}

export async function releaseSandboxHistoryLock(lock: string, state: string) {
  if (await sandboxLockState(lock) !== state) throw new Error("Sandbox history lock changed");
  await rm(lock, { recursive: true });
  if (lock !== state) await rm(state, { recursive: true });
}

export async function acquireSandboxHistoryLock(historyDir: string, recovery?: {
  prepare(state: string): Promise<void>;
  recover(lock: string, replace: (previous: string, signal?: AbortSignal) => Promise<void>, legacy: boolean): Promise<void>;
  legacyWaitMs?: number;
  signal?: AbortSignal;
}) {
  const id = await bootId();
  if (!uuid.test(id)) throw new Error("Sandbox host boot identity is invalid");
  const primary = join(historyDir, `.engine-lock-${id.toLowerCase()}`);
  const alternate = `${primary}-legacy`;
  const unscoped = join(historyDir, ".engine-lock");
  const unscopedStat = await lockStat(unscoped);
  const primaryStat = await lockStat(primary);
  let legacy = Boolean(unscopedStat);
  let lock = primary;
  if (unscopedStat) {
    if (!recovery || !unscopedStat.isDirectory()) throw new Error("Sandbox history is locked by a legacy engine");
    await requireLegacyProcessesGone(unscoped, await readRecord(join(unscoped, "owner.json")));
  }
  if (recovery && primaryStat) {
    if (!primaryStat.isDirectory() && !primaryStat.isSymbolicLink()) throw new Error("Invalid sandbox history lock");
    const previous = await sandboxLockState(primary);
    const owner = await readRecord(join(previous, "owner.json"));
    const legacyOwner = owner?.version === 1 && !owner.guest?.ref?.sandboxId;
    if (previous === primary || legacyOwner || !validPid(owner?.ownerPid) || await lockStat(join(previous, "recovery"))) {
      await requireLegacyProcessesGone(previous, owner);
      // Leave the old barrier in place for older Rockets. Modern recoveries
      // serialize on a separate boot-scoped journal before attempting a disk attach.
      lock = alternate;
      legacy = true;
    }
  }
  if (lock === primary && await lockStat(alternate)) {
    throw new Error("Sandbox history is locked by a legacy volume recovery");
  }
  const state = recovery ? await mkdtemp(join(historyDir, ".sandbox-run-")) : lock;
  const publish = () => recovery ? symlink(basename(state), lock, "dir") : mkdir(lock, { mode: 0o700 });
  try {
    await recovery?.prepare(state);
    const deadline = Date.now() + (recovery?.legacyWaitMs ?? 0);
    for (;;) {
      recovery?.signal?.throwIfAborted();
      try {
        await publish();
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (!recovery) throw new Error("Sandbox history is locked by an engine or an unclean shutdown in this boot");
      }
      try {
        await recovery.recover(lock, async (previous, signal) => {
          const replacement = join(state, "history-lock");
          await symlink(basename(state), replacement, "dir");
          if (await sandboxLockState(lock) !== previous) throw new Error("Sandbox history lock changed");
          signal?.throwIfAborted();
          // Commit the prepared journal without leaving the volume unlocked.
          await rename(replacement, lock);
          await rm(previous, { recursive: true, force: true }).catch(() => {});
        }, legacy);
        break;
      } catch (cause) {
        if (!legacy || !(cause instanceof SandboxHistoryBusyError) || Date.now() >= deadline) {
          throw new Error("Sandbox history is locked and automatic recovery could not be verified", { cause });
        }
        await delay(Math.min(100, Math.max(0, deadline - Date.now())), undefined, { signal: recovery.signal });
      }
    }
    return { lock, state, legacy };
  } catch (error) {
    if (state !== lock) await rm(state, { recursive: true, force: true });
    throw error;
  }
}
