import { execFile, fork, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, realpath, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createMicrosandboxProvider, openPrivateVolume, resolveExclusivePrivateVolumeRuntime } from "@openwork/sandbox-microsandbox";
import type { StopRecoveryOptions } from "@openwork/sandbox-microsandbox";
import { assertMandatorySandboxEngine } from "./sandbox-engine-admission.js";
import { assertSandboxEngineRequest } from "./sandbox-engine-gate.js";
import { resolveSandboxMounts, sandboxMountGrants } from "./sandbox-mounts.js";
import type { SandboxHandle } from "@openwork/sandbox";
import { PRIVATE_GUEST_DIRECTORY } from "./sandbox-transfer.js";
import { guestCreationFile, readGuestCreation, recordSandboxStartup, recoverSandboxHistoryLock, sandboxRunLabel, supervisorStoppedFile, type SandboxStartupRecord } from "./sandbox-recovery.js";
import { acquireSandboxHistoryLock, releaseSandboxHistoryLock, supervisorEngineFile } from "./sandbox-history-lock.js";
import { startSandboxRuntime } from "./sandbox-runtime.js";

const exec = promisify(execFile);
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Experimental isolated engine/runtime composition, not a Rocket server entry
 * point. All arguments must come from trusted host policy. In particular, the
 * binary and plugin must be integrity-verified independently of this function,
 * and protectedPaths must include all other sensitive runtime state. */
export async function startSandboxEngine(options: {
  binary: string; pluginDir: string; directory: string; privateRoot: string; historyDir: string;
  image: string; externalDirectory: Readonly<Record<string, unknown>>; protectedPaths: readonly string[];
  providers: Record<string, unknown>; storage?: "private";
  offlineImage?: boolean;
  recoveryWait?: StopRecoveryOptions;
}) {
  const { stdout: version } = await exec(options.binary, ["--version"], { timeout: 10_000 });
  if (!/^(?:opencode\s+)?v?2\.2\.6\s*$/.test(version)) throw new Error("Unsupported sandbox engine version");
  if (!isAbsolute(options.historyDir) || !isAbsolute(options.privateRoot)) throw new Error("Sandbox state directories must be absolute");
  await mkdir(options.historyDir, { recursive: true, mode: 0o700 });
  if (!(await lstat(options.historyDir)).isDirectory()) throw new Error("Sandbox history directory must be a directory, not a symlink");
  const historyDir = await realpath(options.historyDir);
  const workspace = await realpath(options.directory);
  const inside = (candidate: string, parent: string) => {
    const path = relative(parent, candidate);
    return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
  };
  if (inside(historyDir, workspace) || inside(workspace, historyDir)) throw new Error("Sandbox history must be outside the workspace");
  await mkdir(options.privateRoot, { recursive: true, mode: 0o700 });
  if (!(await lstat(options.privateRoot)).isDirectory()) throw new Error("Sandbox private root must be a directory, not a symlink");
  const privateRoot = await realpath(options.privateRoot);
  if (inside(privateRoot, workspace) || inside(workspace, privateRoot)) throw new Error("Sandbox private root must be outside the workspace");
  await chmod(privateRoot, 0o700);
  if (options.storage && Object.keys(options.externalDirectory).length) throw new Error("Private storage does not mount external folders");
  const mounts = options.storage ? [] : await resolveSandboxMounts(
    sandboxMountGrants(options.directory, options.externalDirectory),
    [historyDir, privateRoot, options.pluginDir, options.binary, ...options.protectedPaths],
    options.externalDirectory,
  );
  // Construct the provider here, after validating every bind against sensitive
  // paths. A caller cannot substitute a provider with additional host mounts.
  let provider = createMicrosandboxProvider({ image: options.image, offlineImage: options.offlineImage, network: { egress: "none" }, mounts });
  await chmod(historyDir, 0o700);
  const startup: SandboxStartupRecord | undefined = options.storage === "private" ? {
    version: 2, ownerPid: process.pid, guestName: `rocket-${randomUUID()}`, guestToken: randomBytes(32).toString("hex"),
  } : undefined;
  const reservedGuestPath = join(historyDir, "guest-reservation.json");
  const readReservation = async () => readFile(reservedGuestPath, "utf8").then(text => {
    const value = JSON.parse(text);
    if (!/^rocket-[0-9a-f-]{36}$/.test(value?.guestName) || !/^[0-9a-f]{64}$/.test(value?.guestToken)) {
      throw new Error("Invalid sandbox guest reservation");
    }
    return value as Pick<SandboxStartupRecord, "guestName" | "guestToken">;
  }, error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const { lock, state, legacy } = await acquireSandboxHistoryLock(historyDir, startup ? {
    prepare: path => recordSandboxStartup(path, startup),
    legacyWaitMs: 5_000,
    signal: options.recoveryWait?.signal,
    recover: (path, replace, legacyRecovery) => recoverSandboxHistoryLock(path, replace, provider, async registration => {
      await resolveExclusivePrivateVolumeRuntime();
      // Legacy recovery always proves exclusive admission on the actual disk.
      if (legacyRecovery) return;
      const existing = await readReservation();
      if (existing) {
        if (existing.guestName !== registration.guestName || existing.guestToken !== registration.guestToken) {
          throw new Error("Sandbox guest reservation changed");
        }
        return;
      }
      const temporary = join(historyDir, `guest-reservation-${randomUUID()}.tmp`);
      await writeFile(temporary, JSON.stringify(registration), { mode: 0o600, flag: "wx", flush: true });
      await rename(temporary, reservedGuestPath);
    }, options.recoveryWait),
  } : undefined);
  let root: string;
  try {
    root = await mkdtemp(join(privateRoot, "engine-"));
    await chmod(root, 0o700);
  } catch (error) {
    await releaseSandboxHistoryLock(lock, state);
    throw error;
  }
  let child: ChildProcess | undefined;
  let runtime: Awaited<ReturnType<typeof startSandboxRuntime>> | undefined;
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    const errors: unknown[] = [];
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const process = child;
      const exited = new Promise<void>(resolve => process.once("exit", () => resolve()));
      process.kill("SIGTERM");
      if (!(await Promise.race([exited.then(() => true), delay(3000).then(() => false)]))) {
        if (options.storage === "private") {
          // The supervisor owns the child handle. Keep the lock and let it
          // finish stopping the engine rather than killing its only guardian.
          errors.push(new Error("Could not confirm supervised engine shutdown"));
        } else {
          process.kill("SIGKILL");
          await exited;
        }
      }
    }
    if (startup?.supervisorPid !== undefined) {
      const receipt = await readFile(join(state, supervisorStoppedFile), "utf8").catch(() => null);
      if (receipt !== String(startup.supervisorPid)) errors.push(new Error("Sandbox supervisor shutdown receipt is missing"));
    }
    if (!runtime && (startup?.checkingReservedGuest || startup?.creatingGuest)) {
      errors.push(new Error("Sandbox guest retirement or creation could not be confirmed"));
    }
    try { await runtime?.close(); } catch (error) { errors.push(error); }
    try { await rm(root, { recursive: true, force: true }); } catch (error) { errors.push(error); }
    if (!errors.length) try { await releaseSandboxHistoryLock(lock, state); } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError(errors, "Sandbox cleanup failed");
  })();
  try {
    let guest: SandboxHandle | undefined;
    const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
    // Recheck immediately before the VM is created: a symlink or directory may
    // have changed while the private configuration and exclusive lock were set up.
    // This narrows but does not eliminate the race with the native bind operation.
    const currentMounts = options.storage ? [] : await resolveSandboxMounts(
      sandboxMountGrants(options.directory, options.externalDirectory),
      [historyDir, privateRoot, options.pluginDir, options.binary, ...options.protectedPaths],
      options.externalDirectory,
    );
    if (JSON.stringify(currentMounts) !== JSON.stringify(mounts)) throw new Error("Sandbox mounts changed before startup");
    if (options.storage === "private") {
      const identityPath = join(historyDir, "volume.json");
      let identity = await readFile(identityPath, "utf8").then(text => JSON.parse(text), error => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (legacy && identity?.ready !== true) throw new Error("Legacy sandbox recovery requires an existing verified private volume");
      const persist = async () => {
        const temporary = join(historyDir, `volume-${randomBytes(8).toString("hex")}.tmp`);
        await writeFile(temporary, JSON.stringify(identity), { mode: 0o600, flag: "wx", flush: true });
        await rename(temporary, identityPath);
      };
      if (identity === null) {
        identity = { name: `rocket-${randomBytes(16).toString("hex")}`, owner: randomBytes(32).toString("hex"), ready: false };
        await persist();
      }
      if (typeof identity.ready !== "boolean") throw new Error("Invalid sandbox volume record");
      await openPrivateVolume(identity.name, identity.owner, !identity.ready);
      if (!identity.ready) {
        identity.ready = true;
        await persist();
      }
      const privateVolume = { name: identity.name as string, guestPath: PRIVATE_GUEST_DIRECTORY };
      provider = createMicrosandboxProvider({ image: options.image, offlineImage: options.offlineImage, network: { egress: "none" }, privateVolume });
      if (!startup) throw new Error("Sandbox startup record is missing");
      // Without a trusted journal, do not stop a guest based on a reservation.
      const reservation = legacy ? null : await readReservation();
      const exclusiveRuntime = await resolveExclusivePrivateVolumeRuntime();
      if (reservation) {
        Object.assign(startup, reservation);
        startup.checkingReservedGuest = true;
        startup.diskExclusion = "microsandbox-0.7.15";
        await recordSandboxStartup(state, startup);
      }

      const retireReservedGuest = async (waitMs: number) => {
        if (!reservation) return false;
        const deadline = Date.now() + waitMs;
        do {
          const late = await provider.find({ idempotencyKey: reservation.guestName });
          if (late) {
            const owned = await provider.find({
              idempotencyKey: reservation.guestName,
              labels: { [sandboxRunLabel]: reservation.guestToken },
            });
            if (!owned?.ref.ref.sandboxId || owned.ref.ref.sandboxId !== late.ref.ref.sandboxId) throw new Error("Reserved guest was replaced");
            if (owned.state === "running" || owned.state === "stopped") {
              // If resume or graceful stop fails, recovery must retry this
              // instance rather than accept another guest with the same name.
              startup.guest = owned.ref;
              await recordSandboxStartup(state, startup);
              await provider.destroyForRecovery(owned, { timeoutMs: 120_000, ...options.recoveryWait });
              options.recoveryWait?.signal?.throwIfAborted();
              delete startup.guest;
              await recordSandboxStartup(state, startup);
              return true;
            }
            if (!["creating", "starting", "stopping"].includes(owned.state)) {
              throw new Error("Reserved guest cannot be safely stopped");
            }
          } else if (!waitMs) {
            return false;
          }
          if (Date.now() >= deadline) break;
          await delay(100);
        } while (true);
        return false;
      };

      const createGuest = async () => {
        const creator = fork(fileURLToPath(new URL(`./sandbox-guest-creator.${extension}`, import.meta.url)), [join(state, guestCreationFile)], {
          env: { ...process.env, ...exclusiveRuntime, ELECTRON_RUN_AS_NODE: "1" }, execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"],
        });
        const exited = once(creator, "exit");
        void exited.catch(() => undefined);
        try {
          if (!creator.pid) throw new Error("Sandbox creator identity is missing");
          startup.creatingGuest = true;
          startup.diskExclusion = "microsandbox-0.7.15";
          startup.creatorPid = creator.pid;
          await recordSandboxStartup(state, startup);
          await new Promise<void>((resolve, reject) => {
            creator.send({ image: options.image, privateVolume, name: startup.guestName, labels: { [sandboxRunLabel]: startup.guestToken }, offlineImage: options.offlineImage },
              error => error ? reject(error) : resolve());
          });
          await exited;
          const creation = await readGuestCreation(state, creator.pid);
          if (creation?.outcome !== "created") return undefined;
          const current = await provider.get(creation.guest.ref);
          if (!current || current.ref.ref.name !== startup.guestName || current.state !== "running") throw new Error("Sandbox guest is unavailable");
          return current;
        } catch (error) {
          if (creator.connected) creator.disconnect();
          throw error;
        }
      };

      await retireReservedGuest(0);
      guest = await createGuest();
      // A previous creator may have registered its guest between our lookup
      // and native admission. Retry only after stopping that exact reservation.
      if (!guest && await retireReservedGuest(5_000)) guest = await createGuest();
      if (!guest) throw new Error(legacy
        ? "Legacy sandbox recovery could not obtain exclusive access to the private volume"
        : "Sandbox guest creation could not be confirmed");
      // The replacement itself holds the native disk lock before OpenCode or
      // the sandbox bridge can use the volume. The legacy barrier stays intact.
    }
    runtime = await startSandboxRuntime({
      directory: options.directory, provider,
      guestDirectory: startup ? PRIVATE_GUEST_DIRECTORY : undefined,
      existingGuest: guest,
    });
    if (startup) {
      startup.guest = runtime.guest;
      await recordSandboxStartup(state, startup);
    }
    const config = join(root, "config");
    await mkdir(config, { mode: 0o700 });
    await writeFile(join(config, "opencode.json"), JSON.stringify({
      plugins: [{ package: pathToFileURL(options.pluginDir).href, options: { url: runtime.url, token: runtime.token } }],
      providers: options.providers,
    }), { mode: 0o600 });
    const password = randomBytes(32).toString("base64url");
    const args = ["serve", "--hostname", "127.0.0.1", "--port", "0"];
    const engineEnv = {
      PATH: process.env.PATH, HOME: root, TMPDIR: root,
      XDG_CONFIG_HOME: join(root, "xdg"), XDG_DATA_HOME: join(root, "data"),
      XDG_CACHE_HOME: join(root, "cache"), XDG_STATE_HOME: join(root, "state"),
      OPENCODE_CONFIG_PROJECT_DISABLE: "1", OPENCODE_CONFIG_DIR: config,
      OPENCODE_DB: join(historyDir, "history.db"), OPENCODE_DISABLE_MODELS_FETCH: "true", OPENCODE_PASSWORD: password,
    };
    let enginePid: number | undefined;
    if (startup) {
      const supervisor = fileURLToPath(new URL(`./sandbox-engine-supervisor.${extension}`, import.meta.url));
      child = fork(supervisor, [join(state, supervisorStoppedFile), join(state, supervisorEngineFile), options.binary, ...args], {
        cwd: options.directory, env: { ...engineEnv, ELECTRON_RUN_AS_NODE: "1" },
        execArgv: [], stdio: ["ignore", "pipe", "pipe", "ipc"],
      });
      child.on("message", message => {
        const pid = (message as { enginePid?: unknown })?.enginePid;
        if (typeof pid === "number" && Number.isSafeInteger(pid) && pid > 1) enginePid = pid;
      });
    } else {
      child = spawn(options.binary, args, { cwd: options.directory, env: engineEnv, stdio: ["ignore", "pipe", "pipe"] });
    }
    let output = "", origin = "", spawnError: Error | undefined;
    child.once("error", error => { spawnError = error; });
    for (const stream of [child.stdout, child.stderr]) stream?.on("data", chunk => {
      output = (output + String(chunk)).slice(-16_000);
      const match = output.match(/server listening on (http:\/\/127\.0\.0\.1:\d+)(?:\s|$)/);
      if (match) origin = match[1]!;
    });
    if (startup) {
      if (!child.pid) throw new Error("Sandbox supervisor identity is missing");
      startup.supervisorPid = child.pid;
      await recordSandboxStartup(state, startup);
      await new Promise<void>((resolve, reject) => {
        child!.send("start", error => error ? reject(error) : resolve());
      });
    }
    const deadline = Date.now() + 60_000;
    while (!origin && Date.now() < deadline && !spawnError && child.exitCode === null && child.signalCode === null) await delay(50);
    if (!origin || spawnError) throw new Error(`Sandbox engine failed to start: ${spawnError?.message ?? "listener unavailable"}`);
    const fetchJson = async (path: string, init: { directory: string; timeoutMs: number; method?: string; body?: unknown }) => {
      const url = new URL(path, origin);
      if (url.origin !== origin) throw new Error("Invalid engine URL");
      url.searchParams.set("location[directory]", init.directory);
      const response = await fetch(url, { redirect: "error", method: init.method, headers: { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`, "content-type": "application/json" }, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }), signal: AbortSignal.timeout(init.timeoutMs) });
      return { status: response.status, json: await response.json() as unknown };
    };
    let admitted = false;
    while (!admitted && Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
      try {
        await assertMandatorySandboxEngine({ projectConfigDisabled: true, fetchJson }, { directory: options.directory, version: "2.2.6", expectedPluginPath: options.pluginDir, sandboxBridgeAvailable: true });
        admitted = true;
      } catch { await delay(100); }
    }
    if (!admitted) throw new Error("Sandbox engine admission failed");
    if (startup) {
      if (!enginePid) throw new Error("Sandbox engine process identity is missing");
      startup.enginePid = enginePid;
      await recordSandboxStartup(state, startup);
    }
    // Never hand the engine credential or an unrestricted proxy to consumers.
    // This gate is intentionally narrower than the full Rocket app API.
    return {
      directory: options.directory,
      transfer: runtime.transfer,
      async request(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}) {
        assertSandboxEngineRequest(path, init.method ?? "GET", init.body);
        if (child?.exitCode !== null || child?.signalCode !== null || closing) throw new Error("Sandbox engine unavailable");
        return fetchJson(path, { ...init, directory: options.directory, timeoutMs: init.timeoutMs ?? 30_000 });
      },
      close,
    };
  } catch (error) {
    try { await close(); } catch (cleanup) {
      const message = legacy && error instanceof Error ? error.message : "Sandbox engine startup and cleanup failed";
      throw new AggregateError([error, cleanup], message);
    }
    throw error;
  }
}
