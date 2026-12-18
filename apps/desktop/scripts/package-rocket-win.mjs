import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(desktop, "dist-rocket-win");
const version = JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf8")).version;
const args = process.argv.slice(2);
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function run(command, commandArgs, options = {}) {
  return execFileSync(command, commandArgs, {
    cwd: desktop,
    stdio: "inherit",
    shell: process.platform === "win32",
    ...options,
  });
}

async function main() {
  if (args.length || process.platform !== "win32" || process.arch !== "x64") {
    throw new Error("Execute package:rocket:win no Windows x64.");
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Versão do desktop inválida para empacotamento: ${version}`);
  }

  // The Windows distribution starts unsigned. SignPath signs the installer in
  // CI after approval; no local token or certificate should be inherited here.
  const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" };
  for (const name of ["CSC_LINK", "CSC_KEY_PASSWORD", "WIN_CSC_LINK", "WIN_CSC_KEY_PASSWORD"]) {
    delete env[name];
  }

  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });

  run(pnpm, ["run", "build:electron"], { env });
  run(pnpm, [
    "exec",
    "electron-builder",
    "--config",
    "electron-builder.rocket-win.yml",
    "--x64",
    "--publish",
    "never",
  ], { env });

  const installerName = `Rocket-win-x64-${version}.exe`;
  const installer = path.join(output, installerName);
  const manifest = path.join(output, "latest.yml");
  if (!existsSync(installer) || statSync(installer).size === 0) {
    throw new Error(`Instalador do Rocket não foi gerado: ${installerName}`);
  }
  if (!existsSync(manifest)) {
    throw new Error("electron-builder não gerou latest.yml para o Rocket Windows.");
  }
  const manifestContent = readFileSync(manifest, "utf8");
  if (!manifestContent.includes(installerName)) {
    throw new Error("latest.yml não referencia o instalador do Rocket.");
  }
  const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!new RegExp(`^version:\\s*['"]?${escapedVersion}['"]?\\s*$`, "m").test(manifestContent)) {
    throw new Error(`latest.yml não contém a versão ${version}.`);
  }
  console.log(installer);
}

await main();
