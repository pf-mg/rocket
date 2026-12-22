import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertFileWithinBudget } from "./size-budget.mjs";

const desktop = fileURLToPath(new URL("../", import.meta.url));
// ROCKET_WIN_OUTPUT_DIR permite gerar em outra pasta (ex.: quando dist-rocket-win está em uso).
const output = process.env.ROCKET_WIN_OUTPUT_DIR
  ? path.resolve(process.env.ROCKET_WIN_OUTPUT_DIR)
  : path.join(desktop, "dist-rocket-win");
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

  // Optional local signing: ROCKET_WIN_SIGN_SHA1 is the SHA-1 thumbprint of a
  // code-signing certificate in the Windows user store (CurrentUser\My). The
  // private key stays in the store; nothing secret goes through this script.
  const signSha1 = (process.env.ROCKET_WIN_SIGN_SHA1 ?? "").replace(/\s+/g, "").toUpperCase();
  if (signSha1 && !/^[0-9A-F]{40}$/.test(signSha1)) {
    throw new Error("ROCKET_WIN_SIGN_SHA1 deve ter 40 caracteres hexadecimais.");
  }
  const signArgs = signSha1
    ? [
        `-c.win.signtoolOptions.certificateSha1=${signSha1}`,
        "-c.win.signtoolOptions.signingHashAlgorithms=sha256",
      ]
    : [];
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });

  run(pnpm, ["run", "build:electron"], { env });
  run(pnpm, [
    "exec",
    "electron-builder",
    "--config",
    "electron-builder.rocket-win.yml",
    `-c.directories.output=${output}`,
    "--x64",
    "--publish",
    "never",
    ...signArgs,
  ], { env });

  const installerName = `Rocket-win-x64-${version}.exe`;
  const installer = path.join(output, installerName);
  const msiName = `Rocket-win-x64-${version}.msi`;
  const msi = path.join(output, msiName);
  const manifest = path.join(output, "latest.yml");
  if (!existsSync(installer) || statSync(installer).size === 0) {
    throw new Error(`Instalador do Rocket não foi gerado: ${installerName}`);
  }
  if (!existsSync(msi) || statSync(msi).size === 0) {
    throw new Error(`Instalador MSI do Rocket não foi gerado: ${msiName}`);
  }
  for (const file of [installer, msi]) assertFileWithinBudget(file, "win");
  // Nome fixo (sem versão) para o link estável releases/latest/download/Rocket-win-x64.msi.
  copyFileSync(msi, path.join(output, "Rocket-win-x64.msi"));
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
  if (signSha1) {
    for (const file of [installer, msi]) {
      const status = execFileSync(
        "powershell",
        ["-NoProfile", "-Command", `(Get-AuthenticodeSignature -LiteralPath '${file}').Status`],
        { encoding: "utf8" },
      ).trim();
      console.log(`Assinatura de ${path.basename(file)}: ${status}`);
      if (status === "NotSigned" || status === "HashMismatch") {
        throw new Error(`${path.basename(file)} não foi assinado corretamente (${status}).`);
      }
    }
  }
  console.log(installer);
  console.log(msi);
}

await main();
