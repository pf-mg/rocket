import { writeFile, rename } from "node:fs/promises";
import { createMicrosandboxProvider } from "@openwork/sandbox-microsandbox";

const [receipt] = process.argv.slice(2);
if (!receipt || !process.connected) process.exit(1);

let started = false;
async function finish(result: object) {
  const temporary = `${receipt}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify({ pid: process.pid, ...result }), { mode: 0o600, flag: "wx", flush: true });
  await rename(temporary, receipt!);
}

process.once("disconnect", () => {
  // Once requested, finish creation even when the caller dies. The detached
  // VM is returned to recovery through the same durable receipt.
  if (!started) void finish({ outcome: "not-started" }).then(() => process.exit(0), () => process.exit(1));
});
process.once("message", async message => {
  started = true;
  try {
    const { image, privateVolume, name, labels, offlineImage } = message as {
      image: string; privateVolume: { name: string; guestPath: string }; name: string; labels: Record<string, string>; offlineImage?: boolean;
    };
    const provider = createMicrosandboxProvider({ image, offlineImage, network: { egress: "none" }, privateVolume });
    const guest = await provider.create({ idempotencyKey: name, image: null, labels, env: {}, storage: [], exposePorts: [] }, { timeoutMs: 120_000 });
    await finish({ outcome: "created", guest });
    process.exit(0);
  } catch {
    // A failure may leave work in the native backend. Recovery must verify
    // the guest by its reserved name and label if there is no receipt.
    process.exit(1);
  }
});
