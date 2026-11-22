import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createMicrosandboxProvider } from "./index.js";
import { createSandboxToolHost } from "../../../apps/server/src/sandbox-tool-host.js";

test("Rocket guest tools execute in a real microVM and cannot read unmounted host files", { skip: process.env.MICROSANDBOX_LIVE !== "1", timeout: 180_000 }, async () => {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "rocket-guest-workspace-")));
  const outside = await realpath(await mkdtemp(join(tmpdir(), "rocket-guest-outside-")));
  const secretPath = join(outside, "private.txt");
  await writeFile(secretPath, "host-only-sentinel");
  const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" }, mounts: [{ hostPath: workspace, guestPath: workspace, access: "rw" }] });
  let handle;
  try {
    handle = await provider.create({ idempotencyKey: `rocket-live-${randomUUID()}`, image: null, labels: {}, env: {}, storage: [], exposePorts: [] }, { timeoutMs: 120_000 });
    const host = createSandboxToolHost({ provider, cwd: workspace, acquire: async () => handle! });
    const kernel = await host.execute("shell", { command: "uname -s" });
    assert.match(kernel.content[0].text, /Linux/);
    const outsideResult = await host.execute("shell", { command: `if test -e '${secretPath}'; then echo visible; else echo unavailable; fi` });
    assert.match(outsideResult.content[0].text, /unavailable/);
    await host.execute("write", { path: `${workspace}/created.txt`, content: "guest-output" });
    assert.equal(await readFile(join(workspace, "created.txt"), "utf8"), "guest-output");
    assert.equal(await readFile(secretPath, "utf8"), "host-only-sentinel");
  } finally {
    if (handle) await provider.destroy(handle, { timeoutMs: 120_000 });
    await rm(workspace, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
