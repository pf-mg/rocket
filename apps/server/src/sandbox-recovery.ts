import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SandboxProvider, SandboxRef } from "@openwork/sandbox";
import { releaseSandboxHistoryLock, sandboxLockState } from "./sandbox-history-lock.js";

export const sandboxRunLabel = "rocket.sandbox.run";
export const supervisorStoppedFile = "supervisor-stopped";
export const supervisorEngineFile = "supervisor-engine.json";
export const guestCreationFile = "guest-creation.json";

export type SandboxStartupRecord = {
  version: 2;
  ownerPid: number;
  guestName: string;
  guestToken: string;
  creatingGuest?: true;
  diskExclusion?: "microsandbox-0.7.15";
  creatorPid?: number;
  guest?: SandboxRef;
  supervisorPid?: number;
  enginePid?: number;
};

export async function recordSandboxStartup(state: string, record: SandboxStartupRecord) {
  const temporary = join(state, `owner-${randomBytes(8).toString("hex")}.tmp`);
  await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: "wx", flush: true });
  await rename(temporary, join(state, "owner.json"));
}

function isGone(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 1 || pid > 2_147_483_647) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

async function waitForExit(pid: unknown, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (!isGone(pid) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  return isGone(pid);
}

async function requireSupervisorStopped(state: string, pid: number, enginePid?: number) {
  if (!await waitForExit(pid, 6_000)) throw new Error("Previous sandbox supervisor is still present");
  const receipt = await readFile(join(state, supervisorStoppedFile), "utf8").catch(() => null);
  if (receipt === String(pid)) return;
  // The supervisor may have died after launching its only child, before it
  // acknowledged shutdown. Require independent evidence of that child's exit.
  const launch = await readFile(join(state, supervisorEngineFile), "utf8").then(JSON.parse, () => null);
  const recordedEngine = launch?.supervisorPid === pid ? launch.enginePid : enginePid;
  if (!isGone(recordedEngine)) throw new Error("Previous sandbox supervisor did not confirm shutdown");
}

export async function readGuestCreation(state: string, pid: number) {
  const receipt = await readFile(join(state, guestCreationFile), "utf8").then(JSON.parse, () => null);
  if (receipt?.pid !== pid) return null;
  if (receipt.outcome === "not-started") return { outcome: "not-started" } as const;
  if (receipt.outcome === "created") return { outcome: "created", guest: receipt.guest as import("@openwork/sandbox").SandboxHandle } as const;
  return null;
}

/** PID reuse is a refusal. Recovery never signals a process by a journal PID. */
export async function recoverSandboxHistoryLock(
  lock: string,
  provider: SandboxProvider,
  reserveMissing?: (registration: Pick<SandboxStartupRecord, "guestName" | "guestToken">) => Promise<void>,
) {
  const state = await sandboxLockState(lock);
  const claim = join(state, "recovery");
  await mkdir(claim, { mode: 0o700 });
  let cleared = false;
  try {
    const record = JSON.parse(await readFile(join(state, "owner.json"), "utf8"));
    if (!isGone(record.ownerPid)) throw new Error("Previous sandbox owner is still present or cannot be verified");

    let guest: SandboxRef | undefined = record.guest;
    if (record.version === 2) {
      if (record.supervisorPid !== undefined) await requireSupervisorStopped(state, record.supervisorPid, record.enginePid);
      if (record.enginePid !== undefined && !isGone(record.enginePid)) throw new Error("Previous sandbox engine is still present");
      if (!/^rocket-[0-9a-f-]{36}$/.test(record.guestName) || !/^[0-9a-f]{64}$/.test(record.guestToken)) {
        throw new Error("Previous sandbox guest registration is invalid");
      }
      let creationNotStarted = false;
      if (record.creatorPid !== undefined) {
        if (!await waitForExit(record.creatorPid, 8_000)) throw new Error("Previous guest creation is still running; retry recovery");
        const creation = await readGuestCreation(state, record.creatorPid);
        if (creation?.outcome === "created") guest ??= creation.guest?.ref;
        creationNotStarted = creation?.outcome === "not-started";
      }
      if (!guest && record.creatingGuest && !creationNotStarted) {
        const pending = await provider.find({ idempotencyKey: record.guestName, labels: { [sandboxRunLabel]: record.guestToken } });
        if (pending) {
          guest = pending.ref;
        } else {
          if (record.diskExclusion !== "microsandbox-0.7.15" || !reserveMissing || await provider.find({ idempotencyKey: record.guestName })) {
            throw new Error("Previous guest creation outcome is unknown");
          }
          // Preserve the identity before releasing the old lock. A late
          // creation must compete for the same guest name and disk lock.
          await reserveMissing({ guestName: record.guestName, guestToken: record.guestToken });
        }
      }
    } else {
      if (!isGone(record.enginePid) || (record.supervisorPid !== undefined && !isGone(record.supervisorPid))) {
        throw new Error("Previous sandbox processes are still present or cannot be verified");
      }
      if (!guest) throw new Error("Previous sandbox guest identity is missing");
    }
    if (guest) {
      if (guest.providerId !== provider.id || !guest.ref?.sandboxId || !guest.ref.name ||
          (record.version === 2 && guest.ref.name !== record.guestName)) throw new Error("Previous sandbox guest identity is invalid");
      const current = await provider.get(guest);
      if (current) await provider.destroy(current, { timeoutMs: 120_000 });
      else if (await provider.find({ idempotencyKey: guest.ref.name })) {
        throw new Error("Previous sandbox guest name now identifies a different instance");
      }
    }
    await releaseSandboxHistoryLock(lock, state);
    cleared = true;
  } finally {
    if (!cleared) await rm(claim, { recursive: true, force: true });
  }
}
