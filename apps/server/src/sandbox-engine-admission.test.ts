import { expect, test } from "bun:test";
import { assertMandatorySandboxEngine } from "./sandbox-engine-admission.js";

const options = { directory: "/project", version: "2.2.6", expectedPluginPath: "/trusted/sandbox-plugin", sandboxBridgeAvailable: true };
const plugin = { id: "openwork.sandbox", state: { status: "active" }, source: { type: "local", path: "/trusted/sandbox-plugin" } };
const engine = (response: unknown = { data: [plugin] }, status = 200) => ({ projectConfigDisabled: true, async fetchJson() { return { status, json: response }; } });

test("accepts only the verified engine, process isolation, bridge and active trusted plugin", async () => {
  await expect(assertMandatorySandboxEngine(engine(), options)).resolves.toBeUndefined();
  for (const [candidate, settings] of [
    [null, options],
    [{ ...engine(), projectConfigDisabled: false }, options],
    [engine(), { ...options, version: "0.0.0-beta-19086" }],
    [engine(), { ...options, sandboxBridgeAvailable: false }],
    [engine({ data: [{ ...plugin, source: { type: "local", path: "/project/plugin" } }] }), options],
    [engine({ data: [{ ...plugin, state: { status: "failed" } }] }), options],
    [engine({ data: [plugin, plugin] }), options],
    [engine({ data: [plugin, { ...plugin, source: { type: "local", path: "/project/other" } }] }), options],
    [engine({ data: [] }), options],
    [engine({ data: [plugin] }, 500), options],
    [{ ...engine(), async fetchJson(): Promise<never> { throw new Error("offline"); } }, options],
  ] as const) {
    await expect(assertMandatorySandboxEngine(candidate, settings)).rejects.toMatchObject({ status: 503, code: "sandbox_unavailable" });
  }
});
