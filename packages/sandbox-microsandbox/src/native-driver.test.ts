import assert from "node:assert/strict";
import { test } from "node:test";
import { createNativeDriver } from "./native-driver.js";

test("a failed guest stop never escalates to forced destruction", async () => {
  let destroyed = false;
  const handle = { name: "guest", id: "id", backendKind: "local", status: "running", async stopWithTimeout() { throw new Error("stop failed"); }, async destroy() { destroyed = true; } };
  const sdk = { setDefaultBackend() {}, Sandbox: { async get() { return handle; } } } as unknown as typeof import("microsandbox");
  const driver = createNativeDriver(async () => sdk);
  await assert.rejects(driver.destroy({ name: "guest", id: "id" }, 1000), /stop failed/);
  assert.equal(destroyed, false);
});

test("a replaced guest cannot be destroyed using an old identity", async () => {
  let destroyed = false;
  const handle = { name: "guest", id: "new", backendKind: "local", status: "stopped", async destroy() { destroyed = true; } };
  const sdk = { setDefaultBackend() {}, Sandbox: { async get() { return handle; } } } as unknown as typeof import("microsandbox");
  await assert.rejects(createNativeDriver(async () => sdk).destroy({ name: "guest", id: "old" }, 1000), /removed and created again/);
  assert.equal(destroyed, false);
});

test("a stop that returns without reaching stopped state never destroys the guest", async () => {
  let destroyed = false;
  const handle = { name: "guest", id: "id", backendKind: "local", status: "running", async stopWithTimeout() {}, async destroy() { destroyed = true; } };
  const sdk = { setDefaultBackend() {}, Sandbox: { async get() { return handle; } } } as unknown as typeof import("microsandbox");
  await assert.rejects(createNativeDriver(async () => sdk).destroy({ name: "guest", id: "id" }, 1000), /Cannot confirm sandbox stopped/);
  assert.equal(destroyed, false);
});

test("retiring a paused guest resumes it, confirms stop, and removes it without force", async () => {
  const operations: string[] = [];
  const handle = {
    name: "guest", id: "id", backendKind: "local", status: "paused",
    async resume() { operations.push("resume"); this.status = "running"; },
    async stopWithTimeout() { operations.push("stop"); this.status = "stopped"; },
    async destroy(options: { force: boolean }) {
      assert.equal(options.force, false);
      assert.equal(this.status, "stopped");
      operations.push("destroy");
    },
  };
  const sdk = { setDefaultBackend() {}, Sandbox: { async get() { return handle; } } } as unknown as typeof import("microsandbox");
  await createNativeDriver(async () => sdk).destroy({ name: "guest", id: "id" }, 1000);
  assert.deepEqual(operations, ["resume", "stop", "destroy"]);
});

test("a guest replaced during resume cannot be stopped or destroyed", async () => {
  const handle = {
    name: "guest", id: "id", backendKind: "local", status: "paused",
    async resume() { this.id = "replacement"; this.status = "running"; },
    async stopWithTimeout() { assert.fail("replacement must not be stopped"); },
    async destroy() { assert.fail("replacement must not be destroyed"); },
  };
  const sdk = { setDefaultBackend() {}, Sandbox: { async get() { return handle; } } } as unknown as typeof import("microsandbox");
  await assert.rejects(createNativeDriver(async () => sdk).destroy({ name: "guest", id: "id" }, 1000), /removed and created again/);
});

test("a paused guest with a failed resume or graceful stop is never removed", async () => {
  for (const failure of ["resume", "stop"]) {
    const handle = {
      name: "guest", id: "id", backendKind: "local", status: "paused",
      async resume() {
        if (failure === "resume") throw new Error("resume failed");
        this.status = "running";
      },
      async stopWithTimeout() {
        assert.equal(failure, "stop");
        throw new Error("stop failed");
      },
      async destroy() { assert.fail("guest must be preserved after a lifecycle failure"); },
    };
    const sdk = { setDefaultBackend() {}, Sandbox: { async get() { return handle; } } } as unknown as typeof import("microsandbox");
    await assert.rejects(createNativeDriver(async () => sdk).destroy({ name: "guest", id: "id" }, 1000), new RegExp(`${failure} failed`));
  }
});

test("a timed-out graceful stop can be confirmed without a second stop request", async () => {
  let stopCalls = 0;
  let destroyed = false;
  const handle = {
    name: "guest", id: "id", backendKind: "local", status: "running",
    async stopWithTimeout() {
      stopCalls++;
      setTimeout(() => { this.status = "stopped"; }, 150);
      throw Object.assign(new Error("stop timeout"), { code: "stopTimeout" });
    },
    async destroy({ force }: { force: boolean }) {
      assert.equal(force, false);
      assert.equal(this.status, "stopped");
      destroyed = true;
    },
  };
  const sdk = { setDefaultBackend() {}, Sandbox: { async get() { return handle; } } } as unknown as typeof import("microsandbox");
  await createNativeDriver(async () => sdk).destroy({ name: "guest", id: "id" }, 10);
  assert.equal(stopCalls, 1);
  assert.equal(destroyed, true);
});

test("recovery without cancellation ends after the stop confirmation window", async t => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const timeout = Object.assign(new Error("stop timeout"), { code: "stopTimeout" });
  const handle = {
    name: "guest", id: "id", backendKind: "local", status: "running",
    async stopWithTimeout() { throw timeout; },
    async destroy() { assert.fail("guest must be preserved while its stop is pending"); },
  };
  let lookups = 0;
  const sdk = { setDefaultBackend() {}, Sandbox: { async get() {
    if (++lookups > 1) elapsed = 5_000;
    return handle;
  } } } as unknown as typeof import("microsandbox");
  await assert.rejects(createNativeDriver(async () => sdk).destroy({ name: "guest", id: "id" }, 10, {
    onStopTimeout() {},
    onExtendedWait() { assert.fail("an extended wait requires a cancellation signal"); },
  }), timeout);
});
