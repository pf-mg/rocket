import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, chmod, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import artifacts from "./sandbox-engine-artifacts.json" with { type: "json" };

const exec = promisify(execFile);
const VERSION = "2.2.6";
type Artifact = { url: string; integrity: string };

/** Only upstream's verified local microVM platforms are admitted. */
export function sandboxEngineArtifact(platform: string, arch: string, glibc: boolean): { key: string; artifact: Artifact } {
  if (platform !== "linux" && !(platform === "darwin" && arch === "arm64")) throw new Error("O sandbox local requer macOS Apple Silicon ou Linux compatível com KVM.");
  const key = `${platform}-${arch}${arch === "x64" ? "-baseline" : ""}${platform === "linux" && !glibc ? "-musl" : ""}`;
  const artifact = Object.entries(artifacts.platforms).find(([name]) => name === key)?.[1];
  if (!artifact || artifacts.version !== VERSION) throw new Error(`Engine de sandbox indisponível para ${key}.`);
  return { key, artifact };
}

/** Installs separately from Rocket's normal engine; no project selects it yet. */
export async function installSandboxEngine(cacheRoot: string): Promise<string> {
  const report = process.platform === "linux" ? process.report?.getReport() : undefined;
  const glibc = typeof report === "object" && report !== null && "header" in report && typeof report.header === "object" && report.header !== null && "glibcVersionRuntime" in report.header;
  const { key, artifact } = sandboxEngineArtifact(process.platform, process.arch, glibc);
  const directory = join(cacheRoot, VERSION, key);
  const binary = join(directory, "opencode-sandbox");
  try {
    await access(binary);
    const { stdout } = await exec(binary, ["--version"], { timeout: 10_000 });
    if (!/\bv?2\.2\.6\b/.test(stdout)) throw new Error("Unexpected cached sandbox engine version");
    return binary;
  } catch { /* Install or replace an invalid cached binary. */ }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const staging = await mkdtemp(join(directory, ".install-"));
  try {
    const response = await fetch(artifact.url, { redirect: "error", signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`Download da engine de sandbox falhou: HTTP ${response.status}.`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
    if (integrity !== artifact.integrity) throw new Error("A integridade da engine de sandbox não confere.");
    const archive = join(staging, "engine.tgz");
    await writeFile(archive, bytes, { mode: 0o600 });
    await exec("tar", ["-xzf", archive, "-C", staging, "package/bin/opencode"], { timeout: 60_000 });
    const extracted = join(staging, "package", "bin", "opencode");
    await chmod(extracted, 0o755);
    const { stdout } = await exec(extracted, ["--version"], { timeout: 10_000 });
    if (!/\bv?2\.2\.6\b/.test(stdout)) throw new Error("A versão da engine de sandbox não confere.");
    await rename(extracted, binary);
    return binary;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
