import { expect, test } from "bun:test";
import { chmod, mkdtemp, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startSandboxEngine } from "./sandbox-engine.js";

test.skipIf(process.platform === "win32")("rejects exposed state and never steals an existing history lock", async () => {
  const root = await mkdtemp(join(tmpdir(), "rocket-engine-lock-"));
  const project = join(root, "project"), privateRoot = join(root, "private"), historyDir = join(root, "history"), binary = join(root, "opencode"), pluginDir = join(root, "plugin");
  await mkdir(project); await mkdir(privateRoot); await mkdir(historyDir); await mkdir(pluginDir);
  await writeFile(binary, '#!/bin/sh\necho "opencode v2.2.6"\n'); await chmod(binary, 0o700);
  const options = { binary, directory: project, pluginDir, privateRoot, historyDir, image: "alpine:3.22", externalDirectory: {}, protectedPaths: [], providers: {} };
  try {
    await expect(startSandboxEngine({ ...options, historyDir: join(project, "history") })).rejects.toThrow("outside the workspace");
    await expect(startSandboxEngine({ ...options, privateRoot: join(project, "private") })).rejects.toThrow("outside the workspace");
    await expect(startSandboxEngine({ ...options, externalDirectory: { [`${root}/*`]: "allow" } })).rejects.toThrow("protected runtime state");
    const alias = join(root, "history-alias"); await symlink(historyDir, alias);
    await expect(startSandboxEngine({ ...options, externalDirectory: { [`${alias}/*`]: "allow" } })).rejects.toThrow("protected runtime state");
    await mkdir(join(historyDir, ".engine-lock"));
    await expect(startSandboxEngine(options)).rejects.toThrow("locked");
    await expect(startSandboxEngine({ ...options, storage: "private" })).rejects.toThrow("existing verified private volume");
    expect(await readdir(historyDir)).toEqual([".engine-lock"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
