import { randomBytes } from "node:crypto";
import { readdir, readFile, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SandboxProvider, SandboxRef } from "@openwork/sandbox";
import type { StopRecoveryOptions } from "@openwork/sandbox-microsandbox";
import { isGone, sandboxLockState, SandboxHistoryBusyError, supervisorEngineFile, validPid } from "./sandbox-history-lock.js";

export const sandboxRunLabel = "rocket.sandbox.run";
export const supervisorStoppedFile = "supervisor-stopped";
export const guestCreationFile = "guest-creation.json";

export type SandboxStartupRecord = {
  version: 2;
  ownerPid: number;
  guestName: string;
  guestToken: string;
  checkingReservedGuest?: true;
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

async function claimRecovery(state: string) {
  const visited = new Set<string>();
  let name = "recovery-owner";
  while (!visited.has(name)) {
    visited.add(name);
    const claim = join(state, name);
    try {
      await symlink(String(process.pid), claim);
      return claim;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const owner = await readlink(claim);
    if (!/^[1-9][0-9]*$/.test(owner) || !validPid(Number(owner))) throw new Error("Invalid sandbox history recovery claim");
    if (!isGone(Number(owner))) throw new SandboxHistoryBusyError("Sandbox history recovery is already claimed");
    // Keep a dead owner's claim immutable. Contenders must atomically publish
    // at the same successor path, with no opportunity to remove a live claim.
    name = `recovery-owner-${owner}`;
  }
  throw new Error("Invalid sandbox history recovery claim");
}

/** PID reuse is a refusal. Recovery never signals a process by a journal PID. */
export async function recoverSandboxHistoryLock(
  lock: string,
  replace: (previous: string, signal?: AbortSignal) => Promise<void>,
  provider: SandboxProvider & {
    destroyForRecovery?(handle: Parameters<SandboxProvider["destroy"]>[0], opts: { timeoutMs: number } & StopRecoveryOptions): Promise<void>
  },
  reserveMissing?: (registration: Pick<SandboxStartupRecord, "guestName" | "guestToken">) => Promise<void>,
  recoveryWait?: StopRecoveryOptions,
) {
  // A clean shutdown or another recovery can remove the old journal before
  // we claim it. The caller must go through acquisition again in that case.
  const missingLock = (error: NodeJS.ErrnoException): never => {
    if (error.code === "ENOENT") throw new SandboxHistoryBusyError("Sandbox history lock changed", { cause: error });
    throw error;
  };
  const state = await sandboxLockState(lock).catch(missingLock);
  if (state === lock) throw new Error("Sandbox history lock does not support atomic recovery");
  const claim = await claimRecovery(state).catch(missingLock);
  let replaced = false;
  try {
    // Honor claims published by older versions before the atomic protocol.
    const claims = await readdir(state).catch(missingLock);
    const competing = claims.some(name => {
      if (name === "recovery") return true;
      if (!name.startsWith("recovery-") || /^recovery-owner(?:-[1-9][0-9]*)?$/.test(name)) return false;
      const pid = /^recovery-([1-9][0-9]*)$/.exec(name)?.[1];
      return !isGone(Number(pid));
    });
    if (competing) throw new Error("Sandbox history recovery is already claimed");
    if (await sandboxLockState(lock).catch(missingLock) !== state) throw new SandboxHistoryBusyError("Sandbox history lock changed");
    const record = JSON.parse(await readFile(join(state, "owner.json"), "utf8").catch(missingLock));
    if (!validPid(record.ownerPid)) throw new Error("Previous sandbox owner cannot be verified");
    if (!isGone(record.ownerPid)) throw new SandboxHistoryBusyError("Previous sandbox owner is still present");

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
      if (!guest && (record.checkingReservedGuest || (record.creatingGuest && !creationNotStarted))) {
        const pending = await provider.find({ idempotencyKey: record.guestName, labels: { [sandboxRunLabel]: record.guestToken } });
        if (pending) {
          guest = pending.ref;
          await recordSandboxStartup(state, { ...record, guest });
        } else {
          if (record.diskExclusion !== "microsandbox-0.7.15" || !reserveMissing || await provider.find({ idempotencyKey: record.guestName })) {
            throw new Error("Previous guest creation outcome is unknown");
          }
          // Apply the caller's policy for a late creation before replacing
          // the journal. Recovery requires native disk exclusion either way.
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
      if (current) {
        if (provider.destroyForRecovery) await provider.destroyForRecovery(current, { timeoutMs: 120_000, ...recoveryWait });
        else await provider.destroy(current, { timeoutMs: 120_000 });
      }
      else if (await provider.find({ idempotencyKey: guest.ref.name })) {
        throw new Error("Previous sandbox guest name now identifies a different instance");
      }
    }
    await replace(state, recoveryWait?.signal);
    replaced = true;
  } finally {
    if (!replaced) await rm(claim, { recursive: true, force: true });
  }
}
