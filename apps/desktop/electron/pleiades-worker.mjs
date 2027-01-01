import { createHash, randomUUID } from "node:crypto";
import net from "node:net";
import os from "node:os";
import tls from "node:tls";
import path from "node:path";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { spawn as nodeSpawn } from "node:child_process";

/**
 * "Pleiades Worker" section: install and manage the Worker of this machine.
 *
 * - Trust chain: Platform_CA -> TLS certificate of the gateway -> manifest ->
 *   installer SHA-256. The manifest and the installer come from the same
 *   server, so the hash alone only proves integrity against that server. The
 *   trust comes from the gateway certificate chaining to the Platform_CA, which
 *   is checked (strictly, against that CA only) before anything is downloaded.
 * - The installer is downloaded through the injected `fetcher` (electronNet.fetch,
 *   which applies the Platform_CA), checked against the SHA-256 and size in the
 *   gateway's worker manifest, and only then run from a file.
 * - The registration code reaches the installer through the environment of the
 *   child process only. It is never an argument, never written to disk and
 *   never part of a result.
 * - Only Install_Mode `user` is ever run. For `system` the command to run
 *   with elevated rights is returned and nothing is executed.
 * - Status, models and pause/resume go through the Local_API: JSON lines over
 *   a named pipe (Windows) or a Unix socket (Linux). No network port.
 */

export const WORKER_PIPE_PATH = "\\\\.\\pipe\\pleiades-worker";
const SOCKET_NAME = "pleiades-worker.sock";
const MANIFEST_PATH = "/worker-bundles/manifest.json";
const MAX_MANIFEST_BYTES = 1_000_000;
const MAX_INSTALLER_BYTES = 5_000_000;
const MAX_LOCAL_API_REPLY_BYTES = 1_000_000;
const MAX_OUTPUT_TAIL = 4_000;
const FETCH_TIMEOUT_MS = 30_000;
const LOCAL_API_TIMEOUT_MS = 5_000;
const INSTALL_TIMEOUT_MS = 20 * 60_000;
const CODE_PATTERN = /^[A-Za-z0-9_-]{8,256}$/;
/** The pause tokens the Worker's Local_API accepts (worker/cli/pause.py). */
export const PAUSE_DURATIONS = Object.freeze(["30m", "1h", "2h", "4h", "8h"]);
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const CODE_PLACEHOLDER = "<registration code>";

/**
 * Error with a stable `code`. Electron IPC keeps only the message of a thrown
 * error, so the safe details the UI shows (hashes, exit code) are in it as
 * `key=value` words after the code.
 */
function workerError(code, details) {
  const suffix = details
    ? Object.entries(details)
        .filter(([, value]) => typeof value === "string" || typeof value === "number")
        .filter(([key]) => key !== "output")
        .map(([key, value]) => ` ${key}=${value}`)
        .join("")
    : "";
  return /** @type {Error & { code: string, details: unknown }} */ (
    Object.assign(new Error(`pleiades_worker_${code}${suffix}`), { code, details })
  );
}

/**
 * Normalize the worker URL (the gateway worker port, for example
 * https://pleiades.example.test:4001). Only an https origin is accepted.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeWorkerUrl(value) {
  const text = typeof value === "string" ? value.trim() : "";
  let url;
  try {
    url = new URL(text);
  } catch {
    throw workerError("invalid_url");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw workerError("invalid_url");
  }
  if (url.pathname !== "/" && url.pathname !== "") throw workerError("invalid_url");
  return url.origin;
}

/** @param {unknown} value */
export function validateRegistrationCode(value) {
  const code = typeof value === "string" ? value.trim() : "";
  if (!CODE_PATTERN.test(code)) throw workerError("invalid_code");
  return code;
}

/** @param {unknown} value */
export function normalizeDuration(value) {
  const duration = typeof value === "string" ? value.trim() : "";
  if (!PAUSE_DURATIONS.includes(duration)) throw workerError("invalid_duration");
  return duration;
}

/**
 * Local_API address for this platform.
 * @param {{ platform: string, env: Record<string, string | undefined>, uid?: number | null }} input
 * @returns {string | null}
 */
export function resolveLocalApiPath({ platform, env, uid = null }) {
  if (platform === "win32") return WORKER_PIPE_PATH;
  if (platform !== "linux") return null;
  const runtimeDir = env.XDG_RUNTIME_DIR || (typeof uid === "number" ? `/run/user/${uid}` : "");
  if (!runtimeDir) return null;
  return path.posix.join(runtimeDir, SOCKET_NAME);
}

/**
 * The command the user runs in an elevated shell for Install_Mode `system`.
 * It holds a placeholder instead of the code, so the code is never shown.
 * @param {{ platform: string, serverUrl: string }} input
 */
export function buildElevatedCommand({ platform, serverUrl }) {
  const origin = normalizeWorkerUrl(serverUrl);
  if (platform === "win32") {
    return [
      "# PowerShell as Administrator",
      `$env:PLEIADES_CODE = '${CODE_PLACEHOLDER}'`,
      `& ([scriptblock]::Create((irm '${origin}/install.ps1'))) -Mode system`,
    ].join("\n");
  }
  if (platform === "linux") {
    return [
      `export PLEIADES_CODE='${CODE_PLACEHOLDER}'`,
      `curl -fsSL '${origin}/install.sh' | sudo -E bash -s -- --mode system`,
    ].join("\n");
  }
  throw workerError("unsupported_platform");
}

/**
 * Default certificate check: a TLS handshake with the gateway that trusts the
 * Platform_CA only (`ca` replaces the default roots). Verification is always on
 * (`rejectUnauthorized: true`, host name checked); nothing is sent over the
 * connection. Rejects with the TLS error (its `code` is the reason).
 * @param {{ host: string, port: number, caPem: string, timeoutMs?: number }} input
 * @returns {Promise<{ authorized: true }>}
 */
export function verifyGatewayCertificate({ host, port, caPem, timeoutMs = FETCH_TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve({ authorized: true });
    };
    const socket = tls.connect({
      host,
      port,
      servername: net.isIP(host) === 0 ? host : undefined,
      ca: caPem,
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
    });
    const timer = setTimeout(() => finish(Object.assign(new Error("timeout"), { code: "TIMEOUT" })), timeoutMs);
    socket.once("secureConnect", () => {
      if (socket.authorized) finish(null);
      else finish(Object.assign(new Error("unauthorized"), { code: String(socket.authorizationError || "UNAUTHORIZED") }));
    });
    socket.once("error", finish);
  });
}

function installerFileName(platform) {
  if (platform === "win32") return "install.ps1";
  if (platform === "linux") return "install.sh";
  throw workerError("unsupported_platform");
}

/** Command and arguments that run the installer file in user mode. */
export function buildInstallerInvocation({ platform, scriptPath, serverUrl }) {
  if (platform === "win32") {
    // `-ExecutionPolicy Bypass` exists only on this child's command line
    // (Process scope). It is needed because the installer is a downloaded,
    // unsigned .ps1 that the machine's policy would otherwise block. It changes
    // no registry value and no machine or user policy, and it ends with the
    // process. The script is trusted through the Platform_CA, the TLS
    // check and the manifest SHA-256 and size check, not through signing.
    return {
      command: "powershell.exe",
      args: [
        "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", scriptPath, "-Server", serverUrl, "-Mode", "user",
      ],
    };
  }
  return {
    command: "bash",
    args: [scriptPath, "--server", serverUrl, "--mode", "user", "--yes"],
  };
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function boundedBytes(response, limit) {
  return response.arrayBuffer().then((buffer) => {
    if (buffer.byteLength > limit) throw workerError("download_too_large");
    return Buffer.from(buffer);
  });
}

/** Pick the installer entry of the manifest; null when it publishes none. */
function findInstallerEntry(manifest, file) {
  const entries = Array.isArray(manifest?.installers) ? manifest.installers : [];
  const entry = entries.find((item) => item && item.file === file);
  const sha256 = typeof entry?.sha256 === "string" ? entry.sha256.toLowerCase() : "";
  if (!SHA256_PATTERN.test(sha256)) return null;
  return { sha256, size: Number.isSafeInteger(entry.size) ? entry.size : null };
}

/** Last part of the output, with the code removed if it ever shows up. */
function outputTail(text, code) {
  const clean = code ? text.split(code).join("***") : text;
  return clean.length > MAX_OUTPUT_TAIL ? clean.slice(-MAX_OUTPUT_TAIL) : clean;
}

/**
 * @param {{
 *   fetcher: (url: string, init?: any) => Promise<Response>,
 *   getPlatformCa?: () => { host: string, extraRootPem: string },
 *   verifyCertificate?: (input: { host: string, port: number, caPem: string }) => Promise<unknown>,
 *   platform?: string,
 *   env?: Record<string, string | undefined>,
 *   uid?: number | null,
 *   workDir: string,
 *   spawn?: (command: string, args: string[], options: any) => any,
 *   connect?: (path: string) => any,
 *   writeScript?: (file: string, bytes: Buffer) => Promise<void>,
 *   removeDir?: (dir: string) => Promise<void>,
 * }} deps
 */
export function createPleiadesWorker(deps) {
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const uid = deps.uid ?? (typeof process.getuid === "function" ? process.getuid() : null);
  const spawn = deps.spawn ?? nodeSpawn;
  const connect = deps.connect ?? ((target) => net.createConnection(target));
  const writeScript = deps.writeScript ?? (async (file, bytes) => {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, bytes, { mode: 0o700 });
    if (platform !== "win32") await chmod(file, 0o700);
  });
  const removeDir = deps.removeDir ?? ((dir) => rm(dir, { recursive: true, force: true }));

  const verifyCertificate = deps.verifyCertificate ?? verifyGatewayCertificate;

  /**
   * Refuse unless the gateway certificate chains to the Platform_CA configured
   * for this gateway host. Fails closed: no configured CA, a different host or
   * any handshake error stops the install before the first download.
   */
  async function requireTrustedGateway(serverUrl) {
    const url = new URL(serverUrl);
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const trust = deps.getPlatformCa?.();
    const caPem = typeof trust?.extraRootPem === "string" ? trust.extraRootPem.trim() : "";
    if (!caPem) throw workerError("platform_ca_missing");
    if (trust.host !== host) throw workerError("platform_ca_host_mismatch");
    try {
      await verifyCertificate({ host, port: Number(url.port) || 443, caPem });
    } catch (error) {
      const reason = typeof error?.code === "string" && /^[A-Za-z0-9_]{1,64}$/.test(error.code) ? error.code : "unknown";
      throw workerError("certificate_untrusted", { reason });
    }
  }

  async function fetchLimited(url, limit) {
    const response = await deps.fetcher(url, {
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw workerError("download_failed", { status: response.status });
    return boundedBytes(response, limit);
  }

  /** One request, one reply: a JSON object per line. */
  function localApiRequest(request) {
    const target = resolveLocalApiPath({ platform, env, uid });
    if (!target) return Promise.reject(workerError("unsupported_platform"));
    return new Promise((resolve, reject) => {
      let settled = false;
      let buffer = "";
      const socket = connect(target);
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (error) reject(error);
        else resolve(value);
      };
      const timer = setTimeout(() => finish(workerError("local_api_timeout")), LOCAL_API_TIMEOUT_MS);
      socket.setEncoding?.("utf8");
      socket.on("connect", () => socket.write(`${JSON.stringify(request)}\n`));
      socket.on("data", (chunk) => {
        buffer += String(chunk);
        if (buffer.length > MAX_LOCAL_API_REPLY_BYTES) {
          finish(workerError("local_api_invalid_reply"));
          return;
        }
        const newline = buffer.indexOf("\n");
        if (newline < 0) return;
        let reply;
        try {
          reply = JSON.parse(buffer.slice(0, newline));
        } catch {
          finish(workerError("local_api_invalid_reply"));
          return;
        }
        if (!reply || typeof reply !== "object" || reply.ok !== true) {
          finish(workerError("local_api_refused"));
          return;
        }
        finish(null, reply.result ?? null);
      });
      socket.on("error", (error) => {
        const code = error && typeof error === "object" ? error.code : undefined;
        const missing = code === "ENOENT" || code === "ECONNREFUSED" || code === "ENOTSOCK";
        finish(workerError(missing ? "not_running" : "local_api_error"));
      });
      socket.on("close", () => finish(workerError("local_api_invalid_reply")));
    });
  }

  return {
    /**
     * Status and models of the installed Worker. `state` is `unavailable` when
     * the Local_API does not answer (not installed or not running).
     */
    async status() {
      try {
        const status = await localApiRequest({ op: "status" });
        let models = null;
        try {
          models = await localApiRequest({ op: "models" });
        } catch {
          models = null;
        }
        return /** @type {const} */ ({ state: "available", status, models });
      } catch (error) {
        if (error?.code === "not_running" || error?.code === "unsupported_platform") {
          return /** @type {const} */ ({ state: "unavailable", status: null, models: null, reason: error.code });
        }
        throw error;
      }
    },

    /** @param {{ duration?: string }} [input] */
    async pause(input = {}) {
      const duration = normalizeDuration(input.duration ?? "1h");
      return localApiRequest({ op: "pause", duration });
    },

    async resume() {
      return localApiRequest({ op: "resume" });
    },

    /**
     * @param {{ serverUrl: unknown, code?: unknown, mode?: unknown }} input
     * @returns {Promise<
     *   { mode: "system", command: string } |
     *   { mode: "user", exitCode: number | null, output: string }
     * >}
     */
    async install(input) {
      const serverUrl = normalizeWorkerUrl(input?.serverUrl);
      const mode = input?.mode === "system" ? "system" : "user";
      if (input?.mode !== undefined && input.mode !== "user" && input.mode !== "system") {
        throw workerError("invalid_mode");
      }
      if (mode === "system") {
        // Nothing is downloaded or run: the user runs this with elevated rights.
        return { mode, command: buildElevatedCommand({ platform, serverUrl }) };
      }
      const code = validateRegistrationCode(input?.code);
      const file = installerFileName(platform);

      // Trust first: nothing is downloaded from a gateway the Platform_CA did not issue.
      await requireTrustedGateway(serverUrl);

      const manifestBytes = await fetchLimited(`${serverUrl}${MANIFEST_PATH}`, MAX_MANIFEST_BYTES);
      let manifest;
      try {
        manifest = JSON.parse(manifestBytes.toString("utf8"));
      } catch {
        throw workerError("manifest_invalid");
      }
      const entry = findInstallerEntry(manifest, file);
      if (!entry) throw workerError("manifest_missing_installer");

      const installerBytes = await fetchLimited(`${serverUrl}/${file}`, MAX_INSTALLER_BYTES);
      const actual = sha256Hex(installerBytes);
      if (actual !== entry.sha256 || (entry.size !== null && entry.size !== installerBytes.length)) {
        // Abort before anything touches the disk or runs.
        throw workerError("hash_mismatch", { expected: entry.sha256, actual });
      }

      const dir = path.join(deps.workDir, `pleiades-worker-${randomUUID()}`);
      const scriptPath = path.join(dir, file);
      try {
        await writeScript(scriptPath, installerBytes);
        const { command, args } = buildInstallerInvocation({ platform, scriptPath, serverUrl });
        const result = await new Promise((resolve, reject) => {
          const child = spawn(command, args, {
            env: { ...env, PLEIADES_CODE: code },
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
            shell: false,
          });
          let output = "";
          const collect = (chunk) => {
            output = outputTail(output + String(chunk), code);
          };
          child.stdout?.on("data", collect);
          child.stderr?.on("data", collect);
          const timer = setTimeout(() => {
            child.kill();
            reject(workerError("install_timeout"));
          }, INSTALL_TIMEOUT_MS);
          child.on("error", () => {
            clearTimeout(timer);
            reject(workerError("spawn_failed"));
          });
          child.on("close", (exitCode) => {
            clearTimeout(timer);
            resolve({ exitCode, output: outputTail(output, code) });
          });
        });
        if (result.exitCode !== 0) {
          throw workerError("install_failed", { exit: result.exitCode ?? "none", output: result.output });
        }
        return { mode, exitCode: result.exitCode, output: result.output };
      } finally {
        await removeDir(dir).catch(() => undefined);
      }
    },
  };
}

export function defaultWorkDir() {
  return path.join(os.tmpdir(), "pleiades-worker-install");
}
