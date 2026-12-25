import { describe, expect, test } from "bun:test";

import * as pluginModule from "./rocket-compaction-guard.js";

const { RocketCompactionGuard } = pluginModule;
const sessionID = "ses_1";

type Guard = Awaited<ReturnType<typeof RocketCompactionGuard>>;

async function respond(guard: Guard, id: string, extra: Record<string, unknown> = {}) {
  await guard.event({
    event: {
      type: "message.updated",
      properties: { info: { id, sessionID, role: "assistant", time: { created: 1, completed: 2 }, ...extra } },
    },
  });
}

async function compact(guard: Guard) {
  const output = { enabled: true };
  await guard["experimental.compaction.autocontinue"]({ sessionID }, output);
  return output.enabled;
}

describe("rocket compaction guard", () => {
  test("exports a single plugin factory", () => {
    expect(Object.keys(pluginModule)).toEqual(["RocketCompactionGuard"]);
  });

  test("stops after two compactions in a row that freed no room", async () => {
    const guard = await RocketCompactionGuard();
    await respond(guard, "m1");
    expect(await compact(guard)).toBe(true);
    await respond(guard, "m2");
    expect(await compact(guard)).toBe(true);
    await respond(guard, "m3");
    // Repeated updates and the summary itself are not extra progress.
    await respond(guard, "m3");
    await respond(guard, "s3", { summary: true });
    expect(await compact(guard)).toBe(false);
  });

  test("keeps long tasks running when work happens between compactions", async () => {
    const guard = await RocketCompactionGuard();
    for (let round = 0; round < 6; round += 1) {
      await respond(guard, `a${round}`);
      await respond(guard, `b${round}`);
      expect(await compact(guard)).toBe(true);
    }
  });

  test("a new user message starts over", async () => {
    const guard = await RocketCompactionGuard();
    await compact(guard);
    await compact(guard);
    await guard["chat.message"]({ sessionID });
    expect(await compact(guard)).toBe(true);
    expect(await compact(guard)).toBe(true);
    expect(await compact(guard)).toBe(false);
  });
});
