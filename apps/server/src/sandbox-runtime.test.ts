import { expect, test } from "bun:test";
import { createFakeProvider } from "@openwork/sandbox/testing";
import { startSandboxRuntime } from "./sandbox-runtime.js";

test("runtime binds a bridge to one running guest and destroys it on close", async () => {
  const provider = createFakeProvider();
  const runtime = await startSandboxRuntime({ directory: "/project", provider });
  const send = (directory: string, operation = "status") => fetch(runtime.url, {
    method: "POST", headers: { authorization: `Bearer ${runtime.token}`, "content-type": "application/json" },
    body: JSON.stringify({ directory, operation }),
  });
  try {
    expect((await send("/project")).status).toBe(200);
    expect((await send("/other")).status).toBe(503);
    const record = provider.fake.sandboxes()[0]!;
    provider.fake.setState(record.id, "stopped");
    expect((await send("/project")).status).toBe(503);
  } finally {
    await Promise.all([runtime.close(), runtime.close()]);
  }
  expect(provider.fake.sandboxes()[0]?.state).toBe("missing");
});

test("runtime rejects unsafe workspace paths before creating a guest", async () => {
  const provider = createFakeProvider();
  for (const directory of ["/", "relative", "/project/../other"]) {
    await expect(startSandboxRuntime({ directory, provider })).rejects.toThrow("workspace");
  }
  expect(provider.fake.sandboxes().length).toBe(0);
});

test("shutdown drains an executing guest operation before destroying its VM", async () => {
  let begin!: () => void;
  let finish!: () => void;
  const started = new Promise<void>(resolve => { begin = resolve; });
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const provider = createFakeProvider({ onRun: async () => {
    begin();
    await gate;
    return { exitCode: 0, stdout: "done", stderr: "" };
  } });
  const runtime = await startSandboxRuntime({ directory: "/project", provider });
  const call = fetch(runtime.url, { method: "POST", headers: { authorization: `Bearer ${runtime.token}`, "content-type": "application/json" }, body: JSON.stringify({ operation: "execute", directory: "/project", sessionId: "test", name: "shell", input: { command: "true" } }) }).catch(() => null);
  try {
    await started;
    const closing = runtime.close();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(provider.fake.sandboxes()[0]?.state).toBe("running");
    finish();
    await closing;
    expect(provider.fake.sandboxes()[0]?.state).toBe("missing");
  } finally {
    finish();
    await Promise.allSettled([runtime.close(), call]);
  }
});
