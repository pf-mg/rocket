import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readlink, realpath, symlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const verifiedFiles = ["image.oci.tar", "plugin/package.json", "plugin/server.js"];

async function sandboxRuntimeHome(profile) {
  const directory = join(profile, "microsandbox");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const target = await realpath(directory);
  // Keep persistent data in the profile and give the native Unix sockets a
  // short path. The alias can be recreated after macOS clears /tmp.
  const uid = process.getuid();
  const aliases = join("/tmp", `rocket-msb-${uid}`);
  await mkdir(aliases, { recursive: true, mode: 0o700 });
  const stat = await lstat(aliases);
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077)) throw new Error("Invalid sandbox runtime alias directory");
  const key = createHash("sha256").update(target).digest("hex").slice(0, 16);
  const home = join(aliases, key);
  try {
    await symlink(target, home, "dir");
  } catch (error) {
    if (error.code !== "EEXIST" || await readlink(home) !== target) throw error;
  }
  return home;
}

export async function verifySandboxBundle(assets, manifestPath) {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const { image, imageDigest, files } = manifest;
  if (typeof imageDigest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(imageDigest) ||
      image !== `localhost/rocket-sandbox:alpine-${imageDigest.slice(7)}`) {
    throw new Error("Invalid bundled sandbox image identity");
  }
  for (const file of verifiedFiles) {
    const integrity = createHash("sha256").update(await readFile(join(assets, file))).digest("hex");
    if (files?.[file] !== integrity) throw new Error(`Bundled sandbox resource failed integrity verification: ${file}`);
  }
  return { image, imageDigest };
}

export async function provisionSandboxBundle({ assets, manifestPath, profile, runtime, installEngine }) {
  const { image, imageDigest } = await verifySandboxBundle(assets, manifestPath);
  process.env.MSB_HOME = await sandboxRuntimeHome(profile);
  const binary = await installEngine(join(profile, "engine"), join(assets, "engine.tgz"));
  await exec(runtime, ["image", "load", "--input", join(assets, "image.oci.tar"), "--tag", image], { timeout: 120_000 });
  const { stdout } = await exec(runtime, ["image", "inspect", image, "--format", "json"], { timeout: 15_000 });
  const loaded = JSON.parse(stdout);
  if (loaded.digest !== imageDigest || loaded.architecture !== "arm64" || loaded.os !== "linux") {
    throw new Error("Bundled sandbox image was not registered with the expected digest");
  }
  return { binary, pluginDir: join(assets, "plugin"), image, offlineImage: true };
}
