import { randomUUID } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import type { SandboxHandle, SandboxProvider } from "@openwork/sandbox";
import { createSandboxTransfer } from "./sandbox-transfer.js";
import { createSandboxToolHost } from "./sandbox-tool-host.js";
import { createSandboxToolsBridge } from "./sandbox-tools-bridge.js";

/** Experimental per-workspace composition. The caller must construct a local
 * provider with trusted, validated mounts and networking disabled. This is not
 * an admission policy and is not yet connected to the Rocket application. */
export async function startSandboxRuntime(options: { directory: string; provider: SandboxProvider; guestDirectory?: string; existingGuest?: SandboxHandle; registration?: { name: string; labels: Record<string, string> } }) {
  const { directory, provider } = options;
  if (!isAbsolute(directory) || resolve(directory) !== directory || directory === "/") throw new Error("Invalid sandbox workspace");
  let handle: SandboxHandle | undefined;
  let closing = false;
  const running = new Set<Promise<unknown>>();
  try {
    handle = options.existingGuest ?? await provider.create({ idempotencyKey: options.registration?.name ?? `rocket-${randomUUID()}`, image: null, labels: options.registration?.labels ?? {}, env: {}, storage: [], exposePorts: [] }, { timeoutMs: 120_000 });
    if (handle.ref.providerId !== provider.id || handle.state !== "running") throw new Error("Sandbox did not start");
    const instance = handle;
    const available = async (candidate: string) => {
      if (closing || candidate !== directory) throw new Error("Sandbox unavailable");
      const current = await provider.get(instance.ref);
      if (closing || !current || current.ref.providerId !== provider.id || current.state !== "running") throw new Error("Sandbox unavailable");
      return current;
    };
    const host = createSandboxToolHost({ provider, cwd: options.guestDirectory ?? directory, acquire: () => available(directory) });
    const transfer = options.guestDirectory ? createSandboxTransfer(provider, () => available(directory)) : undefined;
    const track = async <T>(job: Promise<T>): Promise<T> => {
      running.add(job);
      try { return await job; } finally { running.delete(job); }
    };
    const bridge = await createSandboxToolsBridge({
      async status(candidate) { await available(candidate); return { mode: "only" }; },
      async execute(candidate, name, input, call) {
        if (closing || candidate !== directory) throw new Error("Sandbox unavailable");
        return track(host.execute(name, input, call));
      },
    });
    let closePromise: Promise<void> | undefined;
    return {
      url: bridge.url, token: bridge.token, guest: instance.ref,
      transfer: transfer && { importBytes: (bytes: Uint8Array) => track(transfer.importBytes(bytes)), exportBytes: (name: string) => track(transfer.exportBytes(name)) },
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
