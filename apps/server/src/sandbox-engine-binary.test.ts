import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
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
