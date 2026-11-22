import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createMicrosandboxProvider } from "./index.js";
import { startSandboxRuntime } from "../../../apps/server/src/sandbox-runtime.js";

test("composed runtime runs its bridge tools in a real guest and closes it", { skip: process.env.MICROSANDBOX_LIVE !== "1", timeout: 180_000 }, async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "rocket-runtime-")));
  const workspace = join(root, "project");
  await mkdir(workspace);
  const secret = join(root, "secret.txt");
  await writeFile(secret, "host-secret");
  const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" }, mounts: [{ hostPath: workspace, guestPath: workspace, access: "rw" }] });
  let runtime: Awaited<ReturnType<typeof startSandboxRuntime>> | undefined;
  try {
    runtime = await startSandboxRuntime({ directory: workspace, provider });
    const send = async (name: string, input: unknown) => {
      const response = await fetch(runtime!.url, { method: "POST", headers: { authorization: `Bearer ${runtime!.token}`, "content-type": "application/json" }, body: JSON.stringify({ operation: "execute", directory: workspace, name, input, sessionId: "live-test" }) });
      assert.equal(response.status, 200);
      return response.json();
    };
    await send("write", { path: join(workspace, "guest.txt"), content: "guest-write" });
    assert.equal(await readFile(join(workspace, "guest.txt"), "utf8"), "guest-write");
    const result = await send("shell", { command: `if test -e '${secret}'; then echo leaked; else echo inaccessible; fi` });
    assert.match(JSON.stringify(result), /inaccessible/);
    assert.equal(await readFile(secret, "utf8"), "host-secret");
    await runtime.close();
    await assert.rejects(fetch(runtime.url, { method: "POST" }));
  } finally {
    if (runtime) await runtime.close();
    await rm(root, { recursive: true, force: true });
  }
});
