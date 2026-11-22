import assert from "node:assert/strict";
import test from "node:test";
import { resolveRemoteDebugPort } from "./remote-debug-port.mjs";

test("packaged builds keep CDP closed unless a valid port is explicitly requested", async () => {
  for (const requested of [undefined, "", "0", "-1", "65536", "9223junk"]) {
    assert.equal(await resolveRemoteDebugPort({ packaged: true, requested, isFree: () => { throw new Error("must not probe"); } }), 0);
  }
  assert.equal(await resolveRemoteDebugPort({ packaged: true, requested: " 9823 " }), 9823);
});

test("development chooses a free port and honors an explicit port", async () => {
  assert.equal(await resolveRemoteDebugPort({ packaged: false, isFree: async (port) => port === 9225 }), 9225);
  assert.equal(await resolveRemoteDebugPort({ packaged: false, isFree: async () => false }), 0);
  assert.equal(await resolveRemoteDebugPort({ packaged: false, requested: "9823", isFree: () => { throw new Error("must not probe"); } }), 9823);
});
