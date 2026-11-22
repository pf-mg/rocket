import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Sandbox, Volume, setDefaultBackend } from "microsandbox";
import { createNativeDriver } from "./native-driver.js";
import { createMicrosandboxProvider } from "./provider.js";

test("named private volume survives guest replacement", { skip: process.env.MICROSANDBOX_LIVE !== "1", timeout: 180_000 }, async () => {
  setDefaultBackend("local");
  const key = `rocket-volume-${randomUUID()}`;
  const volume = await Volume.builder(key).disk().size(128).create();
  const guests: string[] = [];
  async function guest(suffix: string) {
    const name = `${key}-${suffix}`; guests.push(name);
    return Sandbox.builder(name).image("alpine:3.22").detached(true).disableNetwork().volume("/mnt", mount => mount.named(key)).create();
  }
  try {
    const first = await guest("a");
    const written = await first.execWith("sh", exec => exec.args(["-c", "printf guest-data > /mnt/data"]));
    assert.equal(written.code, 0);
    const firstHandle = await Sandbox.get(guests[0]!);
    await createNativeDriver().destroy({ name: firstHandle.name, id: firstHandle.id }, 120_000);
    const second = await guest("b");
    const read = await second.execWith("sh", exec => exec.args(["-c", "cat /mnt/data"]));
    assert.equal(read.code, 0, read.stderr()); assert.equal(read.stdout(), "guest-data");
    const secondHandle = await Sandbox.get(guests[1]!);
    await createNativeDriver().destroy({ name: secondHandle.name, id: secondHandle.id }, 120_000);
    const provider = createMicrosandboxProvider({ image: "alpine:3.22", network: { egress: "none" }, privateVolume: { name: key, guestPath: "/mnt" } });
    const third = await provider.create({ idempotencyKey: `${key}-c`, image: null, labels: {}, env: {}, storage: [], exposePorts: [] }, { timeoutMs: 120_000 });
    guests.push(`${key}-c`);
    const result = await provider.blocks!.run!(third, { command: "cat /mnt/data", timeoutMs: 30_000 });
    assert.equal(result.exitCode, 0, result.stderr); assert.equal(result.stdout, "guest-data");
    await assert.rejects(guest("contender"), /incompatible disk mode/);
    await provider.destroy(third, { timeoutMs: 120_000 });
  } finally {
    for (const name of guests) { try { await (await Sandbox.get(name)).destroy({ force: true, timeoutMs: 120_000 }); } catch { /* Already destroyed. */ } }
    await Volume.remove(volume.name);
  }
});
