import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installSandboxEngine, sandboxEngineArtifact } from "./sandbox-engine-binary.js";

test("sandbox engine is pinned separately and unsupported platforms fail closed", () => {
  const mac = sandboxEngineArtifact("darwin", "arm64", false);
  expect(mac.key).toBe("darwin-arm64");
  expect(mac.artifact.url).toContain("2.2.6.tgz");
  expect(mac.artifact.integrity).toStartWith("sha512-");
  expect(sandboxEngineArtifact("linux", "x64", true).key).toBe("linux-x64-baseline");
  expect(sandboxEngineArtifact("linux", "arm64", false).key).toBe("linux-arm64-musl");
  expect(() => sandboxEngineArtifact("win32", "x64", false)).toThrow();
  expect(() => sandboxEngineArtifact("darwin", "x64", false)).toThrow();
  expect(() => sandboxEngineArtifact("linux", "mips", true)).toThrow();
});

test.skipIf(process.platform !== "darwin" || process.arch !== "arm64")("never executes an unverified cached binary", async () => {
  const directory = await mkdtemp(join(tmpdir(), "rocket-sandbox-engine-"));
  const cached = join(directory, "2.2.6", "darwin-arm64");
  const marker = join(directory, "executed");
  await mkdir(cached, { recursive: true });
  await writeFile(join(cached, "opencode-sandbox"), `#!/bin/sh\ntouch '${marker}'\necho 'opencode v2.2.6'\n`);
  await chmod(join(cached, "opencode-sandbox"), 0o700);
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(async () => new Response("invalid archive", { status: 200 }), { preconnect: original.preconnect });
  try {
    await expect(installSandboxEngine(directory)).rejects.toThrow("integridade");
    await expect(access(marker)).rejects.toThrow();
  } finally {
    globalThis.fetch = original;
    await rm(directory, { recursive: true, force: true });
  }
});

test.skipIf(process.platform !== "linux" && !(process.platform === "darwin" && process.arch === "arm64"))("refuses a tampered engine archive before extracting it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "rocket-sandbox-engine-"));
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(async () => new Response("invalid archive", { status: 200 }), { preconnect: original.preconnect });
  try {
    await expect(installSandboxEngine(directory)).rejects.toThrow("integridade");
    const versionDir = join(directory, "2.2.6");
    const [architecture] = await readdir(versionDir);
    expect(await readdir(join(versionDir, architecture!))).toEqual([]);
  } finally {
    globalThis.fetch = original;
    await rm(directory, { recursive: true, force: true });
  }
});

test.skipIf(process.platform !== "darwin" || process.arch !== "arm64")("a missing or modified bundled archive never triggers a download", async () => {
  const directory = await mkdtemp(join(tmpdir(), "rocket-sandbox-offline-"));
  const archive = join(directory, "bundle.tgz");
  const original = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = Object.assign(async () => {
    requests++;
    return new Response("unexpected download");
  }, { preconnect: original.preconnect });
  try {
    await expect(installSandboxEngine(directory, archive)).rejects.toThrow("ENOENT");
    await writeFile(archive, "wrong engine");
    await expect(installSandboxEngine(directory, archive)).rejects.toThrow("integridade");
    expect(requests).toBe(0);
  } finally {
    globalThis.fetch = original;
    await rm(directory, { recursive: true, force: true });
  }
});
