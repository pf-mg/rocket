import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const recordDirectory = /^\.sandbox-run-[A-Za-z0-9]+$/;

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
  recover(lock: string): Promise<void>;
}) {
  const legacy = join(historyDir, ".engine-lock");
  const legacyPresent = await lstat(legacy).then(() => true, error => {
    if (error.code === "ENOENT") return false;
    throw error;
  });
  if (legacyPresent) throw new Error("Sandbox history is locked by a legacy engine");
  const id = await bootId();
  if (!uuid.test(id)) throw new Error("Sandbox host boot identity is invalid");
  const lock = join(historyDir, `.engine-lock-${id.toLowerCase()}`);
  const state = recovery ? await mkdtemp(join(historyDir, ".sandbox-run-")) : lock;
  const publish = () => recovery ? symlink(basename(state), lock, "dir") : mkdir(lock, { mode: 0o700 });
  try {
    await recovery?.prepare(state);
    try { await publish(); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (!recovery) throw new Error("Sandbox history is locked by an engine or an unclean shutdown in this boot");
      try {
        await recovery.recover(lock);
        await publish();
      } catch (cause) {
        throw new Error("Sandbox history is locked and automatic recovery could not be verified", { cause });
      }
    }
    return { lock, state };
  } catch (error) {
    if (state !== lock) await rm(state, { recursive: true, force: true });
    throw error;
  }
}
