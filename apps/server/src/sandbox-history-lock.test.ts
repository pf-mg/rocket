import { expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMicrosandboxProvider } from "@openwork/sandbox-microsandbox";
import { acquireSandboxHistoryLock, releaseSandboxHistoryLock, sandboxLockState, SandboxHistoryBusyError, supervisorEngineFile } from "./sandbox-history-lock.js";
import { recoverSandboxHistoryLock } from "./sandbox-recovery.js";

test.skipIf(process.platform !== "darwin" && process.platform !== "linux")("replaces a crashed recovery journal only after claiming it and checking cancellation", async () => {
  const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" } });
  const history = await mkdtemp(join(tmpdir(), "rocket-recovery-lock-"));
  const stopped = spawnSync(process.execPath, ["-e", ""]);
  const active = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const exited = once(active, "exit");
  const abort = new AbortController();
  const prepare = (state: string) => writeFile(join(state, "owner.json"), JSON.stringify({
    version: 2,
    ownerPid: stopped.pid,
    guestName: "rocket-00000000-0000-0000-0000-000000000000",
    guestToken: "0".repeat(64),
  }));
  const recover: NonNullable<Parameters<typeof acquireSandboxHistoryLock>[1]>["recover"] = (lock, replace) =>
    recoverSandboxHistoryLock(lock, replace, provider, undefined, { signal: abort.signal });
  try {
    expect(stopped.status).toBe(0);
    await once(active, "spawn");
    const { lock, state } = await acquireSandboxHistoryLock(history, { prepare, recover });
    const journal = await readFile(join(state, "owner.json"), "utf8");
    const activeClaim = join(state, `recovery-${active.pid}`);
    await mkdir(activeClaim);
    await expect(acquireSandboxHistoryLock(history, { prepare, recover })).rejects.toThrow("is locked");
    expect(await sandboxLockState(lock)).toBe(state);
    active.kill("SIGKILL");
    await exited;

    const deadClaim = join(state, "recovery-owner");
    await symlink(String(stopped.pid), deadClaim);
    abort.abort();
    await expect(acquireSandboxHistoryLock(history, { prepare, recover })).rejects.toThrow("is locked");
    expect(await sandboxLockState(lock)).toBe(state);
    expect(await readFile(join(state, "owner.json"), "utf8")).toBe(journal);
    expect(await readlink(deadClaim)).toBe(String(stopped.pid));

    const next = await acquireSandboxHistoryLock(history, {
      prepare: nextState => writeFile(join(nextState, "owner.json"), "next journal"),
      recover: (path, replace) => recoverSandboxHistoryLock(path, replace, provider),
    });
    expect(next.lock).toBe(lock);
    expect(next.state).not.toBe(state);
    expect(await readFile(join(lock, "owner.json"), "utf8")).toBe("next journal");
  } finally {
    active.kill();
    await exited;
    await rm(history, { recursive: true, force: true });
  }
});

test.skipIf(process.platform !== "darwin" && process.platform !== "linux")("keeps the legacy barrier and serializes private recovery on a separate journal", async () => {
  const history = await mkdtemp(join(tmpdir(), "rocket-legacy-lock-"));
  try {
    const old = await acquireSandboxHistoryLock(history);
    const owner = join(old.state, "owner.json");
    const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" } });
    const recovery = {
      prepare: (path: string) => writeFile(join(path, "owner.json"), JSON.stringify({ version: 2, ownerPid: process.pid })),
      recover: (lock: string, replace: Parameters<typeof recoverSandboxHistoryLock>[1]) =>
        recoverSandboxHistoryLock(lock, replace, provider),
    };
    await writeFile(owner, JSON.stringify({ enginePid: process.pid }));
    await expect(acquireSandboxHistoryLock(history, recovery)).rejects.toThrow("locked by a recorded process");

    await rm(owner);
    const launch = join(old.state, supervisorEngineFile);
    await writeFile(launch, JSON.stringify({ enginePid: process.pid }));
    await expect(acquireSandboxHistoryLock(history, recovery)).rejects.toThrow("locked by a recorded process");
    await rm(launch);

    const recovered = await acquireSandboxHistoryLock(history, recovery);
    expect(recovered.legacy).toBe(true);
    expect(recovered.lock).not.toBe(old.lock);
    await expect(acquireSandboxHistoryLock(history, recovery)).rejects.toThrow("is locked");
    await releaseSandboxHistoryLock(recovered.lock, recovered.state);
    expect(await sandboxLockState(old.lock)).toBe(old.state);
  } finally {
    await rm(history, { recursive: true, force: true });
  }
});

test.skipIf(process.platform !== "darwin" && process.platform !== "linux")("a waiting legacy recovery takes over after the previous owner dies", async () => {
  const history = await mkdtemp(join(tmpdir(), "rocket-legacy-takeover-"));
  const previous = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const exited = once(previous, "exit");
  const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" } });
  const recover: NonNullable<Parameters<typeof acquireSandboxHistoryLock>[1]>["recover"] = (lock, replace) =>
    recoverSandboxHistoryLock(lock, replace, provider);
  const prepare = (ownerPid: number | undefined) => (state: string) => writeFile(join(state, "owner.json"), JSON.stringify({
    version: 2,
    ownerPid,
    guestName: "rocket-00000000-0000-0000-0000-000000000000",
    guestToken: "0".repeat(64),
  }));
  try {
    await once(previous, "spawn");
    const legacy = await acquireSandboxHistoryLock(history);
    const held = await acquireSandboxHistoryLock(history, { prepare: prepare(previous.pid), recover });
    const next = await acquireSandboxHistoryLock(history, {
      prepare: prepare(process.pid),
      legacyWaitMs: 2_000,
      async recover(lock, replace, legacy) {
        try {
          await recover(lock, replace, legacy);
        } catch (error) {
          if (error instanceof SandboxHistoryBusyError) previous.kill("SIGKILL");
          throw error;
        }
      },
    });
    expect((await exited)[1]).toBe("SIGKILL");
    expect(next.lock).toBe(held.lock);
    expect(next.state).not.toBe(held.state);
    expect(await sandboxLockState(legacy.lock)).toBe(legacy.state);
  } finally {
    previous.kill();
    await exited;
    await rm(history, { recursive: true, force: true });
  }
});
