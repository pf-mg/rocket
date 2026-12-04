import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

// Values only apply when the variable is unset or empty, matching the previous
// POSIX `${VAR:-default}` behavior.
const variants = {
  desktop: {
    env: {
      OPENWORK_DEV_MODE: "1",
      OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "9823",
    },
    command: pnpmCmd,
    args: ["--filter", "@openwork/desktop", "dev"],
  },
  worktree: {
    env: {
      OPENWORK_DEV_MODE: "1",
      OPENWORK_DEV_PROFILE: "auto",
      OPENWORK_ELECTRON_USE_MOCK_KEYCHAIN: "1",
      OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "0",
      PORT: "0",
    },
    command: pnpmCmd,
    args: ["--filter", "@openwork/desktop", "dev"],
  },
  electron: {
    env: { OPENWORK_DEV_MODE: "1" },
    command: pnpmCmd,
    args: ["--filter", "@openwork/desktop", "dev:electron"],
  },
  ui: {
    env: { OPENWORK_DEV_MODE: "1" },
    command: pnpmCmd,
    args: ["--filter", "@openwork/app", "dev"],
  },
  "headless-web": {
    env: { OPENWORK_DEV_MODE: "1" },
    command: process.execPath,
    args: [path.join(rootDir, "scripts", "dev-headless-web.ts")],
  },
};

function needsShell(command) {
  return process.platform === "win32" && /\.(cmd|bat)$/i.test(command);
}

let variantName = "desktop";
let passthrough = process.argv.slice(2);
const requested = process.argv[2];
if (requested && !requested.startsWith("-")) {
  if (!Object.hasOwn(variants, requested)) {
    console.error(
      `[dev] Unknown target "${requested}". Use one of: ${Object.keys(variants).join(", ")}`,
    );
    process.exit(1);
  }
  variantName = requested;
  passthrough = process.argv.slice(3);
}

const variant = variants[variantName];
const env = { ...process.env };
for (const [key, value] of Object.entries(variant.env)) {
  if (!env[key]) {
    env[key] = value;
  }
}

const child = spawn(variant.command, [...variant.args, ...passthrough], {
  cwd: rootDir,
  env,
  stdio: "inherit",
  shell: needsShell(variant.command),
});

child.once("error", (error) => {
  console.error(`[dev] Failed to start "${variant.command}": ${error.message}`);
  process.exit(1);
});

child.once("exit", (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
