/** @jsxImportSource react */
import { expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { useSystemState, type SystemStateControls } from "../src/react-app/kernel/system-state";

async function renderSystemState(reloadImpl: () => Promise<boolean>) {
  await GlobalRegistrator.register();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let current: SystemStateControls | null = null;
  function Probe() {
    current = useSystemState({
      hasActiveRuns: () => false,
      canReloadWorkspaceEngine: () => true,
      reloadWorkspaceEngine: reloadImpl,
      setError: () => {},
    });
    return null;
  }
  await act(async () => {
    root.render(<Probe />);
  });
  const get = () => {
    if (!current) throw new Error("system state not rendered");
    return current;
  };
  return {
    get,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      await GlobalRegistrator.unregister();
    },
  };
}

test("a failed reload parks the error, and a new change unparks auto-reload", async () => {
  const harness = await renderSystemState(async () => false);
  try {
    await act(async () => {
      harness.get().markReloadRequired("skills", { type: "skill", name: "impeccable", action: "added" });
    });
    expect(harness.get().reload.reloadPending).toBe(true);

    await act(async () => {
      await harness.get().reloadWorkspaceEngine();
    });
    expect(harness.get().reload.reloadPending).toBe(true);
    expect(harness.get().reload.reloadError).not.toBeNull();

    // A later install (or any new filesystem change) must clear the stale
    // error so auto-reload attempts the engine again instead of staying
    // parked forever with a stale `/` menu.
    await act(async () => {
      harness.get().markReloadRequired("skills", { type: "skill", name: "humanizer", action: "added" });
    });
    expect(harness.get().reload.reloadPending).toBe(true);
    expect(harness.get().reload.reloadError).toBeNull();
  } finally {
    await harness.unmount();
  }
});

test("a successful reload still clears the pending state", async () => {
  const harness = await renderSystemState(async () => true);
  try {
    await act(async () => {
      harness.get().markReloadRequired("commands", { type: "command", name: "ship", action: "added" });
    });
    await act(async () => {
      await harness.get().reloadWorkspaceEngine();
    });
    expect(harness.get().reload.reloadPending).toBe(false);
    expect(harness.get().reload.reloadError).toBeNull();
  } finally {
    await harness.unmount();
  }
});
