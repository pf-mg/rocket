import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout } from "node:timers/promises";
import { assertFileWithinBudget } from "./size-budget.mjs";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(desktop, "dist-rocket-mac");
const version = JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf8")).version;
const [mode, ...extraArgs] = process.argv.slice(2);
const local = mode === "--local";
const unsigned = mode === "--unsigned";
const adHoc = local || unsigned;
const bundleId = "com.github.pf-mg.rocket";

function run(command, args, options = {}) {
  return execFileSync(command, args, { cwd: desktop, stdio: "inherit", ...options });
}

function capture(command, args) {
  return run(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function verifyDeveloperId(target, team) {
  // Apple's Developer ID Application certificate OID, restricted to the selected team.
  const requirement = `anchor apple generic and certificate leaf[subject.OU] = "${team}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`;
  run("codesign", ["--verify", "--strict", "-R", requirement, target]);
}

// Squirrel.Mac only installs an update that satisfies the designated requirement
// of the running app. The default for an ad hoc signature is the hash of that
// exact build, which no other version can satisfy, so pin it to the bundle id.
// This does not prove who signed the app: authenticity of an update relies on
// HTTPS and the SHA-512 in latest-mac.yml. Developer ID builds do not use this.
function signAdHocWithStableRequirement(app) {
  const requirement = `designated => identifier "${bundleId}"`;
  run("codesign", ["--force", "--sign", "-", "--timestamp=none", "--options", "runtime",
    "--preserve-metadata=entitlements", `-r=${requirement}`, app]);
  if (!capture("codesign", ["--display", "-r-", app]).split("\n").includes(requirement)) {
    throw new Error("Rocket.app não recebeu a regra fixa de assinatura; o macOS recusaria a próxima atualização.");
  }
}

async function notarize(archive, target, profile) {
  const auth = ["--keychain-profile", profile];
  const result = JSON.parse(capture("xcrun", [
    "notarytool", "submit", archive, ...auth, "--wait", "--timeout", "30m", "--output-format", "json",
  ]));
  if (result.status !== "Accepted") {
    if (result.id) run("xcrun", ["notarytool", "log", result.id, ...auth]);
    throw new Error(`Notarização recusada: ${result.status}`);
  }
  console.log(`Notarização aceita: ${result.id}`);
  for (let attempt = 1; ; attempt++) {
    try {
      run("xcrun", ["stapler", "staple", target]);
      break;
    } catch (error) {
      if (error.status !== 65 || attempt === 5) throw error;
      await setTimeout(15_000 * attempt);
    }
  }
  run("xcrun", ["stapler", "validate", target]);
}

async function main() {
  if ((mode && !adHoc) || extraArgs.length || process.platform !== "darwin" || process.arch !== "arm64") {
    throw new Error("Execute package:rocket:mac [--local|--unsigned] no macOS Apple Silicon.");
  }
  let identity = "-";
  let team;
  const profile = process.env.ROCKET_NOTARY_KEYCHAIN_PROFILE?.trim();
  if (!adHoc) {
    const identities = [...capture("security", ["find-identity", "-v", "-p", "codesigning"])
      .matchAll(/^\s*\d+\) ([A-F0-9]{40}) "Developer ID Application: [^"\n]+ \(([A-Z0-9]{10})\)"\s*$/gm)];
    const selected = process.env.ROCKET_MAC_SIGN_IDENTITY?.trim().toUpperCase();
    const matches = selected ? identities.filter(match => match[1] === selected) : identities;
    if (matches.length !== 1 || !profile) {
      throw new Error("A distribuição requer uma identidade Developer ID Application no chaveiro e ROCKET_NOTARY_KEYCHAIN_PROFILE. Se houver mais de uma identidade, informe o hash em ROCKET_MAC_SIGN_IDENTITY.");
    }
    [, identity, team] = matches[0];
    run("xcrun", ["notarytool", "history", "--keychain-profile", profile, "--output-format", "json"], { stdio: ["ignore", "ignore", "inherit"] });
  }

  mkdirSync(output, { recursive: true });
  const staging = mkdtempSync(path.join(output, ".build-"));
  const env = { ...process.env, CSC_NAME: identity, CSC_IDENTITY_AUTO_DISCOVERY: "false",
    OPENWORK_COMPUTER_USE_CODESIGN_IDENTITY: identity, MACOS_NOTARIZE: "false" };
  delete env.CSC_LINK;
  delete env.CSC_KEY_PASSWORD;
  try {
    run("pnpm", ["run", "build:electron"], { env });
    const builder = ["exec", "electron-builder", "--config", "electron-builder.rocket-mac.yml",
      "--arm64", "--publish", "never", `-c.directories.output=${staging}`,
      `-c.mac.identity=${identity}`, `-c.dmg.sign=${!adHoc}`, `-c.forceCodeSigning=${!adHoc}`];
    run("pnpm", [...builder, "--mac", "--dir"], { env });
    const app = path.join(staging, "mac-arm64", "Rocket.app");
    const contents = path.join(app, "Contents");
    if (!existsSync(path.join(contents, "Resources", "app-update.yml"))) {
      throw new Error("Rocket.app foi gerado sem app-update.yml; o atualizador não conseguiria baixar novas versões.");
    }
    if (adHoc) signAdHocWithStableRequirement(app);
    run("codesign", ["--verify", "--deep", "--strict", app]);
    if (team) {
      for (const target of [app, path.join(contents, "Resources/helpers/Rocket Computer Use.app")]) {
        verifyDeveloperId(target, team);
      }
      const archive = path.join(staging, "Rocket.zip");
      run("ditto", ["-c", "-k", "--keepParent", app, archive]);
      await notarize(archive, app, profile);
      run("spctl", ["--assess", "--type", "execute", "--verbose=2", app]);
    }
    run("pnpm", [...builder, "--mac", "dmg", "zip", "--prepackaged", app], { env });
    const name = `Rocket-mac-arm64-${version}.dmg`;
    const zipName = `Rocket-mac-arm64-${version}.zip`;
    const dmg = path.join(staging, name);
    const zip = path.join(staging, zipName);
    const zipBlockmap = `${zip}.blockmap`;
    const manifest = path.join(staging, "latest-mac.yml");
    if (!existsSync(dmg)) throw new Error(`DMG do Rocket não foi gerado: ${name}`);
    if (!existsSync(zip)) throw new Error(`ZIP do Rocket não foi gerado: ${zipName}`);
    assertFileWithinBudget(dmg, "mac");
    if (!existsSync(manifest)) throw new Error("electron-builder não gerou latest-mac.yml para o Rocket.");
    const manifestContent = readFileSync(manifest, "utf8");
    if (!manifestContent.includes(zipName)) {
      throw new Error("latest-mac.yml não referencia o ZIP do Rocket.");
    }
    const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp(`^version:\\s*['"]?${escapedVersion}['"]?\\s*$`, "m").test(manifestContent)) {
      throw new Error(`latest-mac.yml não contém a versão ${version}.`);
    }
    if (adHoc) run("codesign", ["--sign", "-", "--timestamp=none", dmg]);
    run("codesign", ["--verify", "--strict", dmg]);
    run("hdiutil", ["verify", dmg]);
    if (team) {
      verifyDeveloperId(dmg, team);
      await notarize(dmg, dmg, profile);
      run("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", "--verbose=2", dmg]);
    }
    // --local keeps the "teste-local" suffix for operator tests; --unsigned uses
    // the regular release filename for ad hoc signed builds published without
    // Apple Developer ID/notarization.
    const artifact = path.join(output, local ? name.replace(/\.dmg$/, "-teste-local.dmg") : name);
    renameSync(dmg, artifact);
    renameSync(zip, path.join(output, zipName));
    if (existsSync(zipBlockmap)) renameSync(zipBlockmap, path.join(output, `${zipName}.blockmap`));
    renameSync(manifest, path.join(output, "latest-mac.yml"));
    console.log(artifact);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

await main();
