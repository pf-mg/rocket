import { afterAll, expect, test } from "bun:test";

const values = new Map<string, string>();
const previousWindow = (globalThis as { window?: unknown }).window;
(globalThis as { window?: unknown }).window = {
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  },
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

afterAll(() => {
  (globalThis as { window?: unknown }).window = previousWindow;
});

test("resolves the session mode before falling back to workspace and defaults", async () => {
  const store = await import("../src/react-app/domains/session/autonomy/session-autonomy-store");

  expect(store.effectiveAutonomyMode("ws-a", "ses-a", "supervised")).toBe("supervised");
  store.setAutonomyMode("ws-a", "ses-a", "fully");
  expect(store.effectiveAutonomyMode("ws-a", "ses-a", "supervised")).toBe("fully");
  expect(store.effectiveAutonomyMode("ws-a", "ses-b", "supervised")).toBe("supervised");
});

test("claims the mode chosen before the session exists", async () => {
  const store = await import("../src/react-app/domains/session/autonomy/session-autonomy-store");

  store.setAutonomyMode("ws-b", null, "semi");
  expect(store.effectiveAutonomyMode("ws-b", "ses-new", "supervised")).toBe("semi");
  store.claimPendingAutonomyMode("ws-b", "ses-new");
  expect(store.effectiveAutonomyMode("ws-b", "ses-new", "supervised")).toBe("semi");
  expect(store.pendingAutonomyMode("ws-b")).toBeUndefined();
  expect(store.effectiveAutonomyMode("ws-b", "ses-next", "supervised")).toBe("supervised");
});
