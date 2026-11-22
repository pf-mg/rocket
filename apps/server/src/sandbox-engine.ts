import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createMicrosandboxProvider } from "@openwork/sandbox-microsandbox";
import { assertMandatorySandboxEngine } from "./sandbox-engine-admission.js";
import { assertSandboxEngineRequest } from "./sandbox-engine-gate.js";
import { resolveSandboxMounts, sandboxMountGrants } from "./sandbox-mounts.js";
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
  providers: Record<string, unknown>;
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
  const mounts = await resolveSandboxMounts(
    sandboxMountGrants(options.directory, options.externalDirectory),
    [historyDir, privateRoot, options.pluginDir, options.binary, ...options.protectedPaths],
    options.externalDirectory,
  );
  // Construct the provider here, after validating every bind against sensitive
  // paths. A caller cannot substitute a provider with additional host mounts.
  const provider = createMicrosandboxProvider({ image: options.image, network: { egress: "none" }, mounts });
  await chmod(historyDir, 0o700);
  // One engine at a time owns a persistent SQLite database. A crash leaves the
  // lock in place for explicit recovery; automatically stealing it can corrupt
  // the database or leave an older engine with live credentials.
  const lock = join(historyDir, ".engine-lock");
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Sandbox history is locked by another engine or an unclean shutdown");
    throw error;
  }
  let root: string;
  try {
    root = await mkdtemp(join(privateRoot, "engine-"));
    await chmod(root, 0o700);
  } catch (error) {
    await rm(lock, { recursive: true, force: true });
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
        process.kill("SIGKILL");
        await exited;
      }
    }
    try { await runtime?.close(); } catch (error) { errors.push(error); }
    try { await rm(root, { recursive: true, force: true }); } catch (error) { errors.push(error); }
    if (!errors.length) try { await rm(lock, { recursive: true, force: true }); } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError(errors, "Sandbox cleanup failed");
  })();
  try {
    // Recheck immediately before the VM is created: a symlink or directory may
    // have changed while the private configuration and exclusive lock were set up.
    // This narrows but does not eliminate the race with the native bind operation.
    const currentMounts = await resolveSandboxMounts(
      sandboxMountGrants(options.directory, options.externalDirectory),
      [historyDir, privateRoot, options.pluginDir, options.binary, ...options.protectedPaths],
      options.externalDirectory,
    );
    if (JSON.stringify(currentMounts) !== JSON.stringify(mounts)) throw new Error("Sandbox mounts changed before startup");
    runtime = await startSandboxRuntime({ directory: options.directory, provider });
    const config = join(root, "config");
    await mkdir(config, { mode: 0o700 });
    await writeFile(join(config, "opencode.json"), JSON.stringify({
      plugins: [{ package: pathToFileURL(options.pluginDir).href, options: { url: runtime.url, token: runtime.token } }],
      providers: options.providers,
    }), { mode: 0o600 });
    const password = randomBytes(32).toString("base64url");
    child = spawn(options.binary, ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
      cwd: options.directory,
      env: {
        PATH: process.env.PATH, HOME: root, TMPDIR: root,
        XDG_CONFIG_HOME: join(root, "xdg"), XDG_DATA_HOME: join(root, "data"),
        XDG_CACHE_HOME: join(root, "cache"), XDG_STATE_HOME: join(root, "state"),
        OPENCODE_CONFIG_PROJECT_DISABLE: "1", OPENCODE_CONFIG_DIR: config,
        OPENCODE_DB: join(historyDir, "history.db"), OPENCODE_DISABLE_MODELS_FETCH: "true", OPENCODE_PASSWORD: password,
      }, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "", origin = "", spawnError: Error | undefined;
    child.once("error", error => { spawnError = error; });
    for (const stream of [child.stdout, child.stderr]) stream?.on("data", chunk => {
      output = (output + String(chunk)).slice(-16_000);
      const match = output.match(/server listening on (http:\/\/127\.0\.0\.1:\d+)(?:\s|$)/);
      if (match) origin = match[1]!;
    });
    const deadline = Date.now() + 60_000;
    while (!origin && Date.now() < deadline && !spawnError && child.exitCode === null && child.signalCode === null) await delay(50);
    if (!origin || spawnError) throw new Error(`Sandbox engine failed to start: ${spawnError?.message ?? "listener unavailable"}`);
    const fetchJson = async (path: string, init: { directory: string; timeoutMs: number; method?: string; body?: unknown }) => {
      const url = new URL(path, origin);
      if (url.origin !== origin) throw new Error("Invalid engine URL");
      url.searchParams.set("location[directory]", init.directory);
      const response = await fetch(url, { method: init.method, headers: { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`, "content-type": "application/json" }, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }), signal: AbortSignal.timeout(init.timeoutMs) });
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
    // Never hand the engine credential or an unrestricted proxy to consumers.
    // This gate is intentionally narrower than the full Rocket app API.
    return {
      directory: options.directory,
      async request(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}) {
        assertSandboxEngineRequest(path, init.method ?? "GET", init.body);
        if (child?.exitCode !== null || child?.signalCode !== null || closing) throw new Error("Sandbox engine unavailable");
        return fetchJson(path, { ...init, directory: options.directory, timeoutMs: init.timeoutMs ?? 30_000 });
      },
      close,
    };
  } catch (error) {
    try { await close(); } catch (cleanup) { throw new AggregateError([error, cleanup], "Sandbox engine startup and cleanup failed"); }
    throw error;
  }
}
