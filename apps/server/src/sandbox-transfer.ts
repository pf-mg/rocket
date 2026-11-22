import { randomUUID } from "node:crypto";
import type { SandboxHandle, SandboxProvider } from "@openwork/sandbox";

export const PRIVATE_GUEST_DIRECTORY = "/mnt";
const maxBytes = 64 * 1024;
const timeoutMs = 15_000;

export function createSandboxTransfer(provider: SandboxProvider, acquire: () => Promise<SandboxHandle>) {
  const run = provider.blocks?.run;
  if (!run) throw new Error("Guest transfer unavailable");
  return {
    async importBytes(bytes: Uint8Array) {
      if (bytes.byteLength > maxBytes) throw new Error("Sandbox import exceeds size limit");
      const name = randomUUID();
      const payload = Buffer.from(bytes).toString("base64");
      const result = await run(await acquire(), {
        command: `set -o pipefail; set -C; umask 077; printf '%s' '${payload}' | base64 -d > '${PRIVATE_GUEST_DIRECTORY}/${name}'`,
        timeoutMs,
      });
      if (result.exitCode !== 0) throw new Error("Sandbox import failed");
      return name;
    },
    async exportBytes(name: string) {
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name)) throw new Error("Invalid sandbox export name");
      const path = `${PRIVATE_GUEST_DIRECTORY}/${name}`;
      // All path resolution and reading happen inside the guest. Cap the
      // stream before encoding it and treat returned content as opaque data.
      const result = await run(await acquire(), {
        command: `set -o pipefail; test -f '${path}' && test ! -L '${path}' && head -c ${maxBytes + 1} '${path}' | base64`,
        timeoutMs,
      });
      if (result.exitCode !== 0) throw new Error("Sandbox export failed");
      const encoded = result.stdout.replace(/\s/g, "");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error("Invalid sandbox export data");
      const bytes = Buffer.from(encoded, "base64");
      if (bytes.length > maxBytes || bytes.toString("base64") !== encoded) throw new Error("Invalid or oversized sandbox export");
      return bytes;
    },
  };
}
