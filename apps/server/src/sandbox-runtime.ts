import { randomUUID } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import type { SandboxHandle, SandboxProvider } from "@openwork/sandbox";
import { createSandboxToolHost } from "./sandbox-tool-host.js";
import { createSandboxToolsBridge } from "./sandbox-tools-bridge.js";

/** Experimental per-workspace composition. The caller must construct a local
 * provider with trusted, validated mounts and networking disabled. This is not
 * an admission policy and is not yet connected to the Rocket application. */
export async function startSandboxRuntime(options: { directory: string; provider: SandboxProvider }) {
  const { directory, provider } = options;
  if (!isAbsolute(directory) || resolve(directory) !== directory || directory === "/") throw new Error("Invalid sandbox workspace");
  let handle: SandboxHandle | undefined;
  let closing = false;
  const running = new Set<Promise<unknown>>();
  try {
    handle = await provider.create({ idempotencyKey: `rocket-${randomUUID()}`, image: null, labels: {}, env: {}, storage: [], exposePorts: [] }, { timeoutMs: 120_000 });
    if (handle.ref.providerId !== provider.id || handle.state !== "running") throw new Error("Sandbox did not start");
    const instance = handle;
    const available = async (candidate: string) => {
      if (closing || candidate !== directory) throw new Error("Sandbox unavailable");
      const current = await provider.get(instance.ref);
      if (closing || !current || current.ref.providerId !== provider.id || current.state !== "running") throw new Error("Sandbox unavailable");
      return current;
    };
    const host = createSandboxToolHost({ provider, cwd: directory, acquire: () => available(directory) });
    const bridge = await createSandboxToolsBridge({
      async status(candidate) { await available(candidate); return { mode: "only" }; },
      async execute(candidate, name, input, call) {
        if (closing || candidate !== directory) throw new Error("Sandbox unavailable");
        const job = host.execute(name, input, call);
        running.add(job);
        try { return await job; } finally { running.delete(job); }
      },
    });
    let closePromise: Promise<void> | undefined;
    return {
      url: bridge.url, token: bridge.token,
      close() {
        if (!closePromise) {
          closing = true;
          closePromise = (async () => {
            try { await bridge.close(); }
            finally {
              await Promise.allSettled([...running]);
              await provider.destroy(instance, { timeoutMs: 120_000 });
            }
          })();
        }
        return closePromise;
      },
    };
  } catch (error) {
    if (handle) {
      try { await provider.destroy(handle, { timeoutMs: 120_000 }); }
      catch (cleanup) { throw new AggregateError([error, cleanup], "Sandbox startup and cleanup failed"); }
    }
    throw error;
  }
}
