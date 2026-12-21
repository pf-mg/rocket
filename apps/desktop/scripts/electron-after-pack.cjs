const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const asar = require("@electron/asar");
const { Arch } = require("electron-builder");

const computerUseHelperAppName = "OpenWork Computer Use.app";

// These packages are imported by the compiled in-process server (server/dist)
// but are not dependencies of @openwork/desktop. The release build stages them
// through prepare-runtime-node-modules.mjs; fail packaging if any is missing.
const requiredPackagedServerModules = [
  "@hyzyla/pdfium",
  "fast-png",
  "jpeg-js",
];

const sidecarBases = [
  "opencode",
];

function targetTriple(platformName, arch) {
  if (platformName === "darwin") {
    if (arch === "arm64") return "aarch64-apple-darwin";
    if (arch === "x64") return "x86_64-apple-darwin";
  }
  if (platformName === "linux") {
    if (arch === "arm64") return "aarch64-unknown-linux-gnu";
    if (arch === "x64") return "x86_64-unknown-linux-gnu";
  }
  if (platformName === "win32") {
    if (arch === "arm64") return "aarch64-pc-windows-msvc";
    if (arch === "x64") return "x86_64-pc-windows-msvc";
  }
  return null;
}

function resolveSidecarsDir(context) {
  if (context.electronPlatformName === "darwin") {
    const entries = fs.existsSync(context.appOutDir) ? fs.readdirSync(context.appOutDir) : [];
    const appName = entries.find((entry) => entry.endsWith(".app"));
    return appName ? path.join(context.appOutDir, appName, "Contents", "Resources", "sidecars") : null;
  }
  return path.join(context.appOutDir, "resources", "sidecars");
}

function resolveMacAppPath(context) {
  if (context.electronPlatformName !== "darwin") return null;
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const direct = path.join(context.appOutDir, appName);
  if (fs.existsSync(direct)) return direct;

  const entries = fs.existsSync(context.appOutDir) ? fs.readdirSync(context.appOutDir) : [];
  const fallback = entries.find((entry) => entry.endsWith(".app"));
  return fallback ? path.join(context.appOutDir, fallback) : null;
}

function resolveAppAsarPath(context) {
  if (context.electronPlatformName === "darwin") {
    const appPath = resolveMacAppPath(context);
    return appPath ? path.join(appPath, "Contents", "Resources", "app.asar") : null;
  }
  return path.join(context.appOutDir, "resources", "app.asar");
}

function normalizeAsarEntryPath(entry, separator) {
  return entry.split(separator).join("/");
}

function verifyRuntimeDependencies(context) {
  const appAsarPath = resolveAppAsarPath(context);
  if (!appAsarPath || !fs.existsSync(appAsarPath)) {
    throw new Error(`Missing packaged app.asar at ${appAsarPath || context.appOutDir}`);
  }
  const packagedFiles = new Set(
    asar
      .listPackage(appAsarPath, { isPack: false })
      .map((entry) => normalizeAsarEntryPath(entry, path.sep)),
  );
  const stagedNodeModules = path.resolve(__dirname, "..", ".electron-runtime", "node_modules");
  const packageJsonPaths = [];
  function visitNodeModules(nodeModulesPath, archivePrefix) {
    for (const entry of fs.readdirSync(nodeModulesPath, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith("@")) {
        visitNodeModules(path.join(nodeModulesPath, entry.name), `${archivePrefix}/${entry.name}`);
        continue;
      }
      const packagePath = path.join(nodeModulesPath, entry.name);
      if (!fs.existsSync(path.join(packagePath, "package.json"))) continue;
      const packageJsonPath = `${archivePrefix}/${entry.name}/package.json`;
      packageJsonPaths.push(packageJsonPath);
      const nestedNodeModules = path.join(packagePath, "node_modules");
      if (fs.existsSync(nestedNodeModules)) {
        visitNodeModules(nestedNodeModules, `${archivePrefix}/${entry.name}/node_modules`);
      }
    }
  }
  if (!fs.existsSync(stagedNodeModules)) {
    throw new Error(`Missing staged MCP runtime at ${stagedNodeModules}`);
  }
  visitNodeModules(stagedNodeModules, "/node_modules");
  if (packageJsonPaths.length === 0) throw new Error("The staged MCP runtime is empty.");
  for (const packageJsonPath of packageJsonPaths) {
    if (!packagedFiles.has(packageJsonPath)) {
      throw new Error(`Missing staged MCP runtime package from app.asar: ${packageJsonPath}`);
    }
  }
  for (const packageName of requiredPackagedServerModules) {
    const packageJsonPath = `/node_modules/${packageName}/package.json`;
    if (!packagedFiles.has(packageJsonPath)) {
      throw new Error(`Missing packaged server runtime package from app.asar: ${packageName}`);
    }
  }
}

function signComputerUseHelper(context) {
  const appPath = resolveMacAppPath(context);
  if (!appPath) return;

  const helperPath = path.join(appPath, "Contents", "Resources", "helpers", computerUseHelperAppName);
  if (!fs.existsSync(helperPath)) {
    throw new Error(`Missing Computer Use helper app at ${helperPath}`);
  }

  const identity = process.env.OPENWORK_COMPUTER_USE_CODESIGN_IDENTITY
    || process.env.CSC_NAME
    || process.env.APPLE_CODESIGN_IDENTITY
    || "-";
  const args = ["--force", "--deep", "--options", "runtime", "--sign", identity];
  if (identity !== "-") args.push("--timestamp");
  args.push(helperPath);

  const result = spawnSync("codesign", args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`codesign failed for Computer Use helper app with status ${result.status}`);
  }
}

function copyExecutableTargetToAlias(sidecarsDir, targetName, aliasName) {
  const targetPath = path.join(sidecarsDir, targetName);
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Missing packaged sidecar for target: ${targetName}`);
  }

  const aliasPath = path.join(sidecarsDir, aliasName);
  fs.copyFileSync(targetPath, aliasPath);
  try {
    fs.chmodSync(aliasPath, 0o755);
  } catch {
    // Windows and some filesystems may ignore chmod.
  }
}

// Native packages ship one directory per OS/architecture. A packaged app only
// runs on its own target, so the rest is dead weight in the installer.
const PLATFORM_PACKAGE_PATTERN =
  /(?:^|-)(darwin|linux|linuxmusl|win32|freebsd)-(x64|arm64|ia32|arm|ppc64|s390x|riscv64)(?:-|$)/;

function nodeArchName(arch) {
  if (arch === Arch.x64 || arch === "x64") return "x64";
  if (arch === Arch.arm64 || arch === "arm64") return "arm64";
  if (arch === Arch.ia32 || arch === "ia32") return "ia32";
  return null;
}

/** True when a package directory name targets another OS or architecture. */
function isForeignPlatformPackage(packageName, platformName, archName) {
  const match = PLATFORM_PACKAGE_PATTERN.exec(packageName);
  if (!match) return false;
  const os = match[1] === "linuxmusl" ? "linux" : match[1];
  return os !== platformName || match[2] !== archName;
}

/**
 * Directories under app.asar.unpacked/node_modules that are not needed on the
 * packaged target: foreign platform packages and onnxruntime-node binaries for
 * other OS/architectures. Returns absolute paths.
 */
function foreignNativePaths(unpackedNodeModules, platformName, archName) {
  const result = [];
  if (!fs.existsSync(unpackedNodeModules)) return result;
  for (const entry of fs.readdirSync(unpackedNodeModules, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const entryPath = path.join(unpackedNodeModules, entry.name);
    const names = entry.name.startsWith("@")
      ? fs.readdirSync(entryPath, { withFileTypes: true }).filter((child) => child.isDirectory()).map((child) => child.name)
      : [entry.name];
    for (const name of names) {
      if (isForeignPlatformPackage(name, platformName, archName)) {
        result.push(entry.name.startsWith("@") ? path.join(entryPath, name) : entryPath);
      }
    }
  }
  const onnxBin = path.join(unpackedNodeModules, "onnxruntime-node", "bin");
  if (fs.existsSync(onnxBin)) {
    for (const napi of fs.readdirSync(onnxBin, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
      const napiPath = path.join(onnxBin, napi.name);
      for (const os of fs.readdirSync(napiPath, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
        const osPath = path.join(napiPath, os.name);
        if (os.name !== platformName) {
          result.push(osPath);
          continue;
        }
        for (const arch of fs.readdirSync(osPath, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
          if (arch.name !== archName) result.push(path.join(osPath, arch.name));
        }
      }
    }
  }
  return result;
}

function extraNativePaths(unpackedNodeModules, platformName, archName) {
  const result = [];
  const sqliteRoot = path.join(unpackedNodeModules, "better-sqlite3");
  if (!fs.existsSync(sqliteRoot)) return result;
  const prebuilds = path.join(sqliteRoot, "prebuilds");
  if (fs.existsSync(prebuilds)) {
    const keep = new Set([`${platformName}-${archName}.node`]);
    if (platformName === "linux") keep.add(`linuxmusl-${archName}.node`);
    for (const entry of fs.readdirSync(prebuilds)) {
      if (!keep.has(entry)) result.push(path.join(prebuilds, entry));
    }
  }
  for (const name of ["deps", "src"]) {
    const target = path.join(sqliteRoot, name);
    if (fs.existsSync(target)) result.push(target);
  }
  return result;
}

/**
 * The microVM sandbox (microsandbox) only runs on macOS Apple Silicon and
 * Linux with KVM; sandbox-mounts.ts refuses Windows. Its native package is
 * loaded only through dynamic imports when the mandatory sandbox starts, so on
 * Windows the hypervisor binaries (about 100 MB per architecture) are unused.
 */
function windowsUnusedNativePaths(unpackedNodeModules) {
  const scope = path.join(unpackedNodeModules, "@superradcompany");
  if (!fs.existsSync(scope)) return [];
  return fs
    .readdirSync(scope, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("microsandbox-win32-"))
    .map((entry) => path.join(scope, entry.name));
}

function resolveNativeUnpackedDir(context) {
  if (context.electronPlatformName === "darwin") {
    const appPath = resolveMacAppPath(context);
    return appPath
      ? path.join(appPath, "Contents", "Resources", "app.asar.unpacked", "node_modules")
      : null;
  }
  return path.join(context.appOutDir, "resources", "app.asar.unpacked", "node_modules");
}

function pruneForeignNativeBinaries(context) {
  const archName = nodeArchName(context.arch);
  if (!archName) return;
  const unpacked = resolveNativeUnpackedDir(context);
  if (!unpacked) return;
  const targets = new Set(foreignNativePaths(unpacked, context.electronPlatformName, archName));
  for (const target of extraNativePaths(unpacked, context.electronPlatformName, archName)) targets.add(target);
  if (context.electronPlatformName === "win32") {
    for (const target of windowsUnusedNativePaths(unpacked)) targets.add(target);
  }
  if (context.electronPlatformName === "darwin" && archName === "arm64") {
    for (const name of ["@superradcompany", "microsandbox", "@microsandbox"]) {
      const target = path.join(unpacked, name);
      if (fs.existsSync(target)) targets.add(target);
    }
  }
  let freed = 0;
  for (const target of targets) {
    if (!fs.existsSync(target)) continue;
    freed += directorySize(target);
    fs.rmSync(target, { recursive: true, force: true });
  }
  console.log(`  • pruned native binaries for other platforms  freed=${(freed / 1048576).toFixed(1)}MB`);
}

/**
 * prepare-sidecar.mjs writes the same OpenCode binary under two names
 * (opencode.exe and opencode-<triple>.exe), about 170 MB each. runtime.mjs
 * tries the triple name first and falls back to opencode.exe, so keep only the
 * generic name. Binaries for other architectures are removed too.
 */
function windowsSidecarsToRemove(entries) {
  const remove = [];
  const hasGeneric = entries.includes("opencode.exe");
  for (const name of entries) {
    if (!/^opencode-.+-pc-windows-msvc\.exe$/.test(name)) continue;
    if (hasGeneric) remove.push(name);
  }
  return remove;
}

function pruneWindowsSidecars(context) {
  const sidecarsDir = resolveSidecarsDir(context);
  if (!sidecarsDir || !fs.existsSync(sidecarsDir)) return;
  const entries = fs.readdirSync(sidecarsDir);
  if (!entries.includes("opencode.exe")) {
    throw new Error(`Missing packaged OpenCode sidecar: ${path.join(sidecarsDir, "opencode.exe")}`);
  }
  for (const name of windowsSidecarsToRemove(entries)) {
    fs.rmSync(path.join(sidecarsDir, name), { force: true });
    console.log(`  • removed duplicate sidecar  file=${name}`);
  }
}

function directorySize(target) {
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const entry of fs.readdirSync(target)) total += directorySize(path.join(target, entry));
  return total;
}

async function afterPack(context) {
  verifyRuntimeDependencies(context);
  if (context.electronPlatformName === "win32") {
    pruneWindowsSidecars(context);
  }
  pruneForeignNativeBinaries(context);
  // context.arch is electron-builder's numeric Arch enum, so targetTriple()
  // (which compares strings) returns null and the block below does not run.
  // Windows is handled above; macOS and Linux keep their current behaviour.
  const triple = targetTriple(context.electronPlatformName, context.arch);
  if (!triple) return;

  const sidecarsDir = resolveSidecarsDir(context);
  if (!sidecarsDir || !fs.existsSync(sidecarsDir)) return;

  const isWindows = context.electronPlatformName === "win32";
  const executableSuffix = isWindows ? ".exe" : "";
  const keep = new Set();

  for (const base of sidecarBases) {
    const aliasName = `${base}${executableSuffix}`;
    const targetName = `${base}-${triple}${executableSuffix}`;
    copyExecutableTargetToAlias(sidecarsDir, targetName, aliasName);
    keep.add(aliasName);
    keep.add(targetName);
  }

  const versionsAlias = "versions.json";
  const versionsTarget = `versions.json-${triple}${executableSuffix}`;
  const versionsTargetPath = path.join(sidecarsDir, versionsTarget);
  if (!fs.existsSync(versionsTargetPath)) {
    throw new Error(`Missing packaged sidecar metadata for target: ${versionsTarget}`);
  }
  fs.copyFileSync(versionsTargetPath, path.join(sidecarsDir, versionsAlias));
  keep.add(versionsAlias);
  keep.add(versionsTarget);

  for (const entry of fs.readdirSync(sidecarsDir)) {
    if (!keep.has(entry)) {
      fs.rmSync(path.join(sidecarsDir, entry), { force: true, recursive: true });
    }
  }

  signComputerUseHelper(context);
}

module.exports = afterPack;
module.exports.default = afterPack;
module.exports.normalizeAsarEntryPath = normalizeAsarEntryPath;
module.exports.isForeignPlatformPackage = isForeignPlatformPackage;
module.exports.foreignNativePaths = foreignNativePaths;
module.exports.extraNativePaths = extraNativePaths;
module.exports.windowsSidecarsToRemove = windowsSidecarsToRemove;
module.exports.windowsUnusedNativePaths = windowsUnusedNativePaths;
