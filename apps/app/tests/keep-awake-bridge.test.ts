import { describe, expect, test } from "bun:test";

import { hasWorkingSession } from "../src/react-app/domains/session/status/keep-awake-bridge";

describe("keep awake", () => {
  test("holds while any session in any workspace is working", () => {
    for (const status of ["thinking", "responding", "compacting"] as const) {
      expect(hasWorkingSession({ one: { a: "idle" }, two: { b: "waiting", c: status } })).toBe(true);
    }
  });

  test("lets the computer sleep when sessions are idle, failed or waiting on the person", () => {
    expect(hasWorkingSession({})).toBe(false);
    expect(hasWorkingSession({ one: { a: "idle", b: "error", c: "waiting" } })).toBe(false);
  });
});
