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
