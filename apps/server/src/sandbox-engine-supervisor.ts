import { spawn, type ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";

const [receipt, launchReceipt, binary, ...args] = process.argv.slice(2);
if (!receipt || !launchReceipt || !binary || !process.connected) process.exit(1);

let engine: ChildProcess | undefined;
let terminating = false;

function finish(code: number) {
  writeFileSync(receipt!, String(process.pid), { flag: "wx", mode: 0o600, flush: true });
  process.exit(code);
}

function stop() {
  if (!engine) { finish(0); return; }
  if (terminating || engine.exitCode !== null || engine.signalCode !== null) return;
  terminating = true;
  engine.kill("SIGTERM");
  const timeout = setTimeout(() => {
    if (engine?.exitCode === null && engine.signalCode === null) engine.kill("SIGKILL");
  }, 2_000);
  timeout.unref();
}

process.once("disconnect", stop);
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
process.once("message", message => {
  if (message !== "start") { finish(1); return; }
  if (!process.connected) { finish(0); return; }
  engine = spawn(binary, args, { env: process.env, stdio: ["ignore", "inherit", "inherit"] });
  engine.once("spawn", () => {
    try {
      writeFileSync(launchReceipt!, JSON.stringify({ supervisorPid: process.pid, enginePid: engine?.pid }), { flag: "wx", mode: 0o600, flush: true });
    } catch { stop(); return; }
    if (!process.connected) { stop(); return; }
    process.send?.({ enginePid: engine?.pid }, error => { if (error) stop(); });
  });
  engine.once("error", () => { if (engine?.pid === undefined) finish(1); });
  engine.once("exit", code => finish(code ?? 0));
});
