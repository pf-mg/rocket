import { chmod, mkdir, readFile, rename, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

/**
 * Makes a fake engine script spawnable as a program, the way the server spawns
 * the real engine (`spawn(bin, args)`, no shell).
 *
 * POSIX: the shebang and the executable bit are enough.
 *
 * Windows ignores both. A `.mjs` file fails with EFTYPE and a `.cmd` launcher
 * is refused without a shell (EINVAL), so the script is compiled once into a
 * standalone `.exe` with `bun build --compile`. The result is cached by content
 * hash under the OS temp dir, and that path is the one spawned. The binary stays outside the fixture
 * directory so a still-exiting process cannot block removing the directory.
 */
/**
 * Whether a fake engine's `process.on("SIGTERM")` handler runs when the server
 * stops it. On Windows `child.kill("SIGTERM")` terminates the process without
 * running handlers, so a test cannot observe a logged "SIGTERM" there.
 */
export const SIGNAL_HANDLERS_RUN = process.platform !== "win32";

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Counts fake engines that were stopped, from the lines they logged. `prefix`
 * selects one engine (e.g. `"<port> "`) or all of them (`""`).
 *
 * POSIX: counts `${prefix}SIGTERM` lines written by the SIGTERM handler, so a
 * second signal to the same engine is counted too.
 * Windows: counts engines that logged `${prefix}PID <pid>` at start and whose
 * process no longer exists.
 */
export function countStoppedEngines(lines: string[], prefix = ""): number {
  if (SIGNAL_HANDLERS_RUN) return lines.filter((line) => line === `${prefix}SIGTERM`).length;
  return lines
    .filter((line) => line.startsWith(`${prefix}PID `))
    .map((line) => Number(line.slice(`${prefix}PID `.length)))
    .filter((pid) => Number.isInteger(pid) && pid > 0 && !isPidAlive(pid)).length;
}

export async function makeSpawnableScript(scriptPath: string): Promise<string> {
  if (process.platform !== "win32") {
    await chmod(scriptPath, 0o755);
    return scriptPath;
  }
  const source = await readFile(scriptPath);
  const hash = createHash("sha256").update(source).digest("hex").slice(0, 16);
  const cacheDir = join(tmpdir(), "rocket-test-fake-bin");
  await mkdir(cacheDir, { recursive: true });
  const cached = join(cacheDir, `${hash}.exe`);
  if (!(await stat(cached).then(() => true, () => false))) {
    const partial = join(cacheDir, `${hash}.${process.pid}.tmp.exe`);
    const build = Bun.spawnSync(
      [process.execPath, "build", "--compile", scriptPath, "--outfile", partial],
      { stdout: "pipe", stderr: "pipe" },
    );
    if (build.exitCode !== 0) {
      throw new Error(`Could not compile fake engine ${basename(scriptPath)}: ${build.stderr.toString()}`);
    }
    await rename(partial, cached).catch(async () => {
      // Another process won the race; the cached binary is equivalent.
      if (!(await stat(cached).then(() => true, () => false))) throw new Error("fake engine cache write failed");
    });
  }
  return cached;
}
