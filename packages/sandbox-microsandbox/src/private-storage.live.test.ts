import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createMicrosandboxProvider } from "./index.js";

test("guest private filesystem works without mounting a host workspace", { skip: process.env.MICROSANDBOX_LIVE !== "1", timeout: 180_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "rocket-private-"));
  const secret = join(root, "secret"); await writeFile(secret, "host-secret");
  const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" }, mounts: [] });
  let guest: Awaited<ReturnType<typeof provider.create>> | undefined;
  try {
    guest = await provider.create({ idempotencyKey: `rocket-private-${randomUUID()}`, image: null, labels: {}, env: {}, storage: [], exposePorts: [] }, { timeoutMs: 120_000 });
    const result = await provider.blocks!.run!(guest, { command: `printf guest-data > /tmp/rocket-test; cat /tmp/rocket-test; if test -e '${secret}'; then echo leaked; else echo inaccessible; fi`, cwd: "/", timeoutMs: 30_000 });
    assert.equal(result.exitCode, 0); assert.match(result.stdout, /guest-data/); assert.match(result.stdout, /inaccessible/);
  } finally {
    if (guest) await provider.destroy(guest, { timeoutMs: 120_000 });
    await rm(root, { recursive: true, force: true });
  }
});
