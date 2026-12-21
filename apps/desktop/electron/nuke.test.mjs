import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  buildNukeWorkerNukeInput,
  buildNukeWorkerPayload,
  buildNukeManifest,
  executeNukeFreshStart,
  runPendingNukeCleanup,
  sanitizeDesktopBootstrapConfig,
  sanitizeDesktopBootstrapFiles,
  scheduleNukeCleanupWorker,
} from "./nuke.mjs";
import { runNukeCleanupWorker } from "./nuke-worker.mjs";
import { resolveRocketPaths } from "@openwork/paths";

const LEGACY_ORCHESTRATOR_DIR_NAME = ["openwork", "orchestrator"].join("-");

function legacyOrchestratorPath(home) {
  return path.join(home, ".openwork", LEGACY_ORCHESTRATOR_DIR_NAME);
}

async function exists(targetPath) {
  try {
    await readFile(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function withTempDir(fn) {
  const root = await mkdtemp(path.join(tmpdir(), "openwork-nuke-test-"));
  try {
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function pendingNukeInput(root) {
  return {
    env: { XDG_CONFIG_HOME: path.join(root, "xdg") },
    homedir: path.join(root, "home"),
    platform: HOST_PLATFORM,
    userDataPath: path.join(root, "userData"),
  };
}

// O sentinela mora numa pasta do Rocket FORA do appRoot: `<appRoot>-reset-pending`.
function pendingNukePath(root) {
  return path.join(`${path.join(root, "userData")}-reset-pending`, ".nuke-pending.json");
}

async function writePendingNuke(root, pending) {
  const pendingPath = pendingNukePath(root);
  await mkdir(path.dirname(pendingPath), { recursive: true });
  await writeFile(pendingPath, `${JSON.stringify(pending, null, 2)}\n`, "utf8");
  return pendingPath;
}

async function readJson(targetPath) {
  return JSON.parse(await readFile(targetPath, "utf8"));
}

function fakeSession() {
  const session = {
    clearStorageData: async () => {},
    flushStorageData: () => {},
  };
  return {
    defaultSession: session,
    fromPartition: () => session,
  };
}

function fakeRuntimeManager() {
  return {
    dispose: async () => {},
    prepareFreshRuntime: async () => {},
    sandboxCleanupOpenworkContainers: async () => ({ candidates: [], removed: [], errors: [] }),
  };
}

function fakeUiControlServer() {
  return { stop: async () => {} };
}

function fakeApp(userDataPath) {
  return {
    isPackaged: true,
    relaunchCount: 0,
    quitCount: 0,
    getPath(name) {
      if (name === "userData") return userDataPath;
      throw new Error(`Unexpected app path ${name}`);
    },
    relaunch() {
      this.relaunchCount += 1;
    },
    quit() {
      this.quitCount += 1;
    },
  };
}

async function tinyDelay(ms = 140) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

const HOST_PLATFORM = process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";

function samePath(a, b) {
  const norm = (value) => path.resolve(value).toLowerCase();
  return norm(a) === norm(b);
}

function includesPath(list, target) {
  return list.some((entry) => samePath(entry, target));
}

function profileInput(root, extra = {}) {
  return {
    env: {},
    homedir: path.join(root, "home"),
    platform: HOST_PLATFORM,
    userDataPath: path.join(root, "userData"),
    ...extra,
  };
}

const EXTERNAL_LEGACY_SEGMENTS = [
  [".opencode"],
  [".openwork"],
  [".openwork", LEGACY_ORCHESTRATOR_DIR_NAME],
  [".openwork", "openwork-server"],
  [".config", "openwork"],
  [".config", "opencode"],
  [".local", "share", "opencode"],
  [".local", "state", "opencode"],
  [".cache", "opencode"],
  [".claude"],
  [".agents"],
];

test("buildNukeManifest só inclui as raízes do Rocket", () => {
  const root = path.resolve("nuke-fixture");
  const input = profileInput(root);
  const manifest = buildNukeManifest(input);
  const rocket = resolveRocketPaths({
    platform: HOST_PLATFORM,
    env: {},
    homeDir: input.homedir,
    identity: "current",
    currentUserData: input.userDataPath,
  });

  assert.deepEqual(manifest.deletePaths.map((entry) => path.resolve(entry)), [rocket.appRoot, rocket.cacheRoot]);
  assert.deepEqual(manifest.partitions, ["default", "persist:openwork-browser"]);
  assert.ok(manifest.deletePaths.every((entry) => rocket.isRocketOwned(entry)));
});

test("buildNukeManifest não inclui pastas de outras ferramentas nem legadas", () => {
  const root = path.resolve("nuke-fixture");
  const input = profileInput(root);
  const manifest = buildNukeManifest(input);

  for (const segments of EXTERNAL_LEGACY_SEGMENTS) {
    const external = path.join(input.homedir, ...segments);
    assert.ok(!includesPath(manifest.deletePaths, external), `não pode apagar ${external}`);
    assert.ok(
      !manifest.deletePaths.some((entry) => samePath(entry, external) || entry.toLowerCase().startsWith(`${external.toLowerCase()}${path.sep}`)),
      `não pode apagar dentro de ${external}`,
    );
  }
});

test("buildNukeManifest apaga só o estado do Rocket nos workspaces, nunca .opencode", () => {
  const root = path.resolve("nuke-fixture");
  const project = path.join(root, "project");
  const other = path.join(root, "other");
  const manifest = buildNukeManifest(profileInput(root, { workspacePaths: [project, other] }));

  for (const workspace of [project, other]) {
    assert.ok(includesPath(manifest.deletePaths, path.join(workspace, ".rocket", "audit")));
    assert.ok(includesPath(manifest.deletePaths, path.join(workspace, ".rocket", "autonomous-executions")));
    assert.ok(includesPath(manifest.deletePaths, path.join(workspace, ".rocket", "config.json")));
    assert.ok(!includesPath(manifest.deletePaths, workspace));
    assert.ok(!includesPath(manifest.deletePaths, path.join(workspace, ".rocket")));
    assert.ok(!includesPath(manifest.deletePaths, path.join(workspace, ".rocket", "skills")));
    assert.ok(!manifest.deletePaths.some((entry) => entry.toLowerCase().includes(`${path.sep}.opencode`)));
  }
});

test("buildNukeManifest ignora variáveis OPENCODE_* e OPENWORK_* herdadas", () => {
  const root = path.resolve("nuke-fixture");
  const input = profileInput(root, {
    env: {
      OPENCODE_CONFIG_DIR: path.join(root, "home", ".opencode"),
      OPENCODE_DB: path.join(root, "home", ".local", "share", "opencode", "opencode.db"),
      OPENWORK_DATA_DIR: path.join(root, "home", ".openwork", "x"),
      XDG_CONFIG_HOME: path.join(root, "xdg"),
    },
  });
  const manifest = buildNukeManifest(input);

  assert.equal(manifest.deletePaths.length, 2);
  assert.ok(manifest.deletePaths.every((entry) => entry.toLowerCase().startsWith(path.join(root, "userData").toLowerCase())));
});

test("buildNukeManifest sem preservação não lista o bootstrap à parte (ele sai com o appRoot)", () => {
  const root = path.resolve("nuke-fixture");
  const manifest = buildNukeManifest(profileInput(root, { preserveBootstrap: false }));

  assert.equal(manifest.preserveBootstrapPath, null);
  assert.ok(!includesPath(manifest.deletePaths, manifest.bootstrapPath));
});

test("buildNukeManifest honra OPENWORK_ELECTRON_USERDATA", () => {
  const root = path.resolve("nuke-fixture");
  const override = path.join(root, "custom-userdata");
  const manifest = buildNukeManifest(profileInput(root, { env: { OPENWORK_ELECTRON_USERDATA: override } }));

  assert.ok(includesPath(manifest.deletePaths, override));
  assert.ok(!includesPath(manifest.deletePaths, path.join(root, "userData")));
});
test("sanitizeDesktopBootstrapConfig strips secrets and keeps deployment fields", () => {
  const writtenAt = "2026-07-20T00:00:00.000Z";
  const sanitized = sanitizeDesktopBootstrapConfig({
    baseUrl: " https://den.example.com ",
    apiBaseUrl: " https://api.den.example.com ",
    requireSignin: true,
    brandAppName: " Acme OpenWork ",
    brandLogoUrl: " https://cdn.example.com/logo.png ",
    brandIconUrl: " https://cdn.example.com/icon.png ",
    handoff: { grant: "secret", denBaseUrl: "https://den.example.com" },
    claimLinks: [{ id: "claim", role: "admin", token: "secret", url: "https://den.example.com", expiresAt: writtenAt }],
    prepared: { skillPath: "/tmp/skill" },
  }, writtenAt);

  assert.deepEqual(sanitized, {
    baseUrl: "https://den.example.com",
    apiBaseUrl: "https://api.den.example.com",
    requireSignin: true,
    brandAppName: "Acme OpenWork",
    brandLogoUrl: "https://cdn.example.com/logo.png",
    brandIconUrl: "https://cdn.example.com/icon.png",
    writtenAt,
  });
});

test("sanitizeDesktopBootstrapFiles strips a BOM-wrapped valid canonical bootstrap", async () => {
  await withTempDir(async (root) => {
    const canonicalPath = path.join(root, "desktop-bootstrap.json");
    await writeFile(canonicalPath, `\ufeff${JSON.stringify({
      baseUrl: "https://den.example.com",
      requireSignin: true,
      handoff: { grant: "secret-grant" },
      claimLinks: [{ token: "secret-token" }],
      prepared: { skillPath: "/tmp/skill" },
    })}`, "utf8");

    assert.equal(await sanitizeDesktopBootstrapFiles({ canonicalPath, legacyPath: null }), true);
    const raw = await readFile(canonicalPath, "utf8");
    const parsed = JSON.parse(raw);

    assert.notEqual(raw.charCodeAt(0), 0xfeff);
    assert.equal(parsed.baseUrl, "https://den.example.com");
    assert.equal(parsed.requireSignin, true);
    assert.equal(parsed.handoff, undefined);
    assert.equal(parsed.claimLinks, undefined);
    assert.equal(parsed.prepared, undefined);
  });
});

test("sanitizeDesktopBootstrapFiles deletes truly malformed bootstrap files", async () => {
  await withTempDir(async (root) => {
    const canonicalPath = path.join(root, "desktop-bootstrap.json");
    await writeFile(canonicalPath, "{not-json secret-grant secret-token", "utf8");

    assert.equal(await sanitizeDesktopBootstrapFiles({ canonicalPath, legacyPath: null }), false);
    assert.equal(await exists(canonicalPath), false);
  });
});

test("sanitizeDesktopBootstrapFiles não lê nem remove nenhum outro arquivo", async () => {
  await withTempDir(async (root) => {
    const canonicalPath = path.join(root, "rocket", "config", "desktop-bootstrap.json");
    const otherPath = path.join(root, "home", ".config", "openwork", "desktop-bootstrap.json");
    await mkdir(path.dirname(canonicalPath), { recursive: true });
    await mkdir(path.dirname(otherPath), { recursive: true });
    await writeFile(canonicalPath, "{not-json secret-grant", "utf8");
    await writeFile(otherPath, JSON.stringify({ baseUrl: "https://external.example.com", requireSignin: true }), "utf8");
    assert.equal(await sanitizeDesktopBootstrapFiles({ canonicalPath, legacyPath: otherPath }), false);
    assert.equal(await exists(canonicalPath), false);
    assert.equal(await exists(otherPath), true);
  });
});
test("runPendingNukeCleanup removes the sentinel after all pending paths are gone", async () => {
  await withTempDir(async (root) => {
    const targetPath = path.join(root, "userData", "locked-runtime.sqlite");
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, "delete me", "utf8");
    const pendingPath = await writePendingNuke(root, {
      paths: [targetPath],
      createdAt: "2026-07-20T00:00:00.000Z",
    });

    const result = await runPendingNukeCleanup(pendingNukeInput(root));

    assert.equal(result.ran, true);
    assert.deepEqual(result.pendingRetry, []);
    assert.deepEqual(result.errors, []);
    assert.ok(result.deleted.includes(targetPath));
    assert.equal(await exists(targetPath), false);
    assert.equal(await exists(pendingPath), false);
  });
});

test("runPendingNukeCleanup rewrites only failed paths and removes them on the next boot", async () => {
  await withTempDir(async (root) => {
    const okPath = path.join(root, "userData", "ok-runtime.sqlite");
    await mkdir(path.dirname(okPath), { recursive: true });
    const failedPath = path.join(root, "userData", "locked-runtime.sqlite");
    await writeFile(okPath, "delete me", "utf8");
    await writeFile(failedPath, "locked", "utf8");
    const createdAt = "2026-07-20T00:00:00.000Z";
    const attemptedAt = "2026-07-21T00:00:00.000Z";
    const pendingPath = await writePendingNuke(root, { paths: [okPath, failedPath], createdAt });

    const firstResult = await runPendingNukeCleanup(pendingNukeInput(root), {
      nowIso: attemptedAt,
      removePathWithRetry: async (targetPath) => {
        if (targetPath === failedPath) return new Error("simulated lock");
        await rm(targetPath, { recursive: true, force: true });
        return null;
      },
    });
    const rewritten = await readJson(pendingPath);

    assert.equal(firstResult.ran, true);
    assert.deepEqual(firstResult.pendingRetry, [failedPath]);
    assert.ok(firstResult.deleted.includes(okPath));
    assert.equal(firstResult.errors.length, 1);
    assert.equal(firstResult.errors[0].path, failedPath);
    assert.equal(await exists(okPath), false);
    assert.equal(await exists(failedPath), true);
    assert.deepEqual(rewritten.paths, [failedPath]);
    assert.equal(rewritten.createdAt, createdAt);
    assert.equal(rewritten.attemptedAt, attemptedAt);

    const secondResult = await runPendingNukeCleanup(pendingNukeInput(root));

    assert.equal(secondResult.ran, true);
    assert.deepEqual(secondResult.pendingRetry, []);
    assert.deepEqual(secondResult.errors, []);
    assert.ok(secondResult.deleted.includes(failedPath));
    assert.equal(await exists(failedPath), false);
    assert.equal(await exists(pendingPath), false);
  });
});

test("runPendingNukeCleanup refuses replayed paths outside an isolated profile", async () => {
  await withTempDir(async (root) => {
    const userDataPath = path.join(root, "userData");
    const productionPath = path.join(root, "home", ".config", "openwork", "tokens.json");
    const profilePath = path.join(userDataPath, "openwork-server-tokens.json");
    await mkdir(path.dirname(productionPath), { recursive: true });
    await mkdir(userDataPath, { recursive: true });
    await writeFile(productionPath, "production secrets", "utf8");
    await writeFile(profilePath, "profile secrets", "utf8");
    // Sentinel shaped by an older build that did not scope paths to the profile.
    const pendingPath = path.join(`${userDataPath}-reset-pending`, ".nuke-pending.json");
    await mkdir(path.dirname(pendingPath), { recursive: true });
    await writeFile(pendingPath, `${JSON.stringify({ paths: [productionPath, profilePath] })}\n`, "utf8");
    // Um sentinela na pasta externa antiga nunca é lido.
    const externalSentinel = path.join(root, "home", ".config", "openwork", ".nuke-pending.json");
    await writeFile(externalSentinel, `${JSON.stringify({ paths: [profilePath] })}\n`, "utf8");

    const result = await runPendingNukeCleanup({
      env: { OPENWORK_ELECTRON_APP_IDENTIFIER: "com.differentai.openwork.dev.wt2" },
      homedir: path.join(root, "home"),
      platform: process.platform === "win32" ? "win32" : "darwin",
      userDataPath,
    });

    assert.equal(result.ran, true);
    assert.ok(result.deleted.includes(profilePath));
    assert.ok(!result.deleted.includes(productionPath));
    assert.equal(await exists(productionPath), true);
    assert.equal(await exists(profilePath), false);
    assert.equal(await exists(pendingPath), false);
  });
});

test("runPendingNukeCleanup removes invalid or empty sentinels without looping", async () => {
  await withTempDir(async (root) => {
    const invalidPendingPath = pendingNukePath(root);
    await mkdir(path.dirname(invalidPendingPath), { recursive: true });
    await writeFile(invalidPendingPath, "{not-json", "utf8");

    const invalidResult = await runPendingNukeCleanup(pendingNukeInput(root));

    assert.equal(invalidResult.ran, false);
    assert.equal(invalidResult.invalid, true);
    assert.equal(await exists(invalidPendingPath), false);

    const emptyPendingPath = await writePendingNuke(root, { paths: [] });
    const emptyResult = await runPendingNukeCleanup(pendingNukeInput(root));

    assert.equal(emptyResult.ran, false);
    assert.equal(emptyResult.invalid, false);
    assert.equal(await exists(emptyPendingPath), false);
  });
});

test("nuke worker payload only serializes safe path inputs", () => {
  const nukeInput = buildNukeWorkerNukeInput({
    env: {
      APPDATA: "C:\\Users\\Alice\\AppData\\Roaming",
      OPENWORK_API_KEY: "secret-api-key",
      OPENWORK_TOKEN: "secret-token",
      OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "9888",
      OPENWORK_TOKEN_STORE: "C:\\Users\\Alice\\AppData\\Roaming\\openwork\\tokens.json",
      XDG_CONFIG_HOME: "/tmp/config",
    },
    homedir: "/tmp/home",
    platform: "darwin",
    userDataPath: "/tmp/userData",
    preserveBootstrap: false,
  });
  const payload = buildNukeWorkerPayload({
    parentPid: 123,
    nukeInput,
    appExecutablePath: process.execPath,
    appArgv: ["--remote-debugging-port=9888", "--remote-debugging-address=0.0.0.0", "--secret=token"],
    pendingPath: "/tmp/config/openwork/.nuke-pending.json",
    nowMs: 1_000,
  });
  const serialized = JSON.stringify(payload);

  assert.equal(payload.nukeInput.env.APPDATA, "C:\\Users\\Alice\\AppData\\Roaming");
  assert.equal(payload.nukeInput.env.XDG_CONFIG_HOME, "/tmp/config");
  assert.equal(payload.nukeInput.env.OPENWORK_TOKEN_STORE, "C:\\Users\\Alice\\AppData\\Roaming\\openwork\\tokens.json");
  assert.equal(payload.nukeInput.preserveBootstrap, false);
  assert.deepEqual(payload.appArgv, []);
  assert.equal(serialized.includes("secret-api-key"), false);
  assert.equal(serialized.includes("secret-token"), false);
  assert.equal(serialized.includes("--secret"), false);
  assert.equal(serialized.includes("0.0.0.0"), false);
  assert.equal(serialized.includes("9888"), false);
  assert.equal(serialized.includes("OPENWORK_ELECTRON_REMOTE_DEBUG_PORT"), false);
  assert.equal(serialized.includes("OPENWORK_API_KEY"), false);
  assert.equal(serialized.includes("OPENWORK_TOKEN\""), false);

  const devPayload = buildNukeWorkerPayload({
    parentPid: 123,
    nukeInput,
    appExecutablePath: process.execPath,
    appArgv: ["/repo/apps/desktop/electron/main.mjs", "--remote-debugging-port=9888"],
    pendingPath: "/tmp/config/openwork/.nuke-pending.json",
    nowMs: 1_000,
  });
  assert.deepEqual(devPayload.appArgv, ["/repo/apps/desktop/electron/main.mjs"]);
});

test("scheduleNukeCleanupWorker launches Electron as Node with a detached safe payload", async () => {
  await withTempDir(async (root) => {
    const input = pendingNukeInput(root);
    input.env.OPENWORK_ELECTRON_REMOTE_DEBUG_PORT = "9888";
    const plan = {
      pendingPath: pendingNukePath(root),
    };
    const app = fakeApp(input.userDataPath);
    let spawnCommand = "";
    let spawnArgs = [];
    let spawnOptions = { detached: false, env: {}, shell: "unset", stdio: "" };
    let unrefCalled = false;

    const result = await scheduleNukeCleanupWorker({
      app,
      input,
      plan,
      execPath: process.execPath,
      argv: [process.execPath, "--remote-debugging-port=9888", "--remote-debugging-address=0.0.0.0", "--ignored"],
      env: { SECRET_TOKEN: "do-not-write", XDG_CONFIG_HOME: input.env.XDG_CONFIG_HOME, OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "9888" },
      spawnFn: (command, args, options) => {
        spawnCommand = command;
        spawnArgs = args;
        spawnOptions = options;
        return { pid: 9876, unref: () => { unrefCalled = true; } };
      },
    });
    const payload = await readJson(result.payloadPath);

    assert.equal(result.pid, 9876);
    assert.equal(unrefCalled, true);
    assert.equal(spawnCommand, process.execPath);
    assert.ok(spawnArgs[0].endsWith("nuke-worker.mjs"));
    assert.equal(spawnArgs[1], result.payloadPath);
    assert.equal(spawnOptions.detached, true);
    assert.equal(spawnOptions.stdio, "ignore");
    assert.equal(spawnOptions.shell, undefined);
    assert.equal(spawnOptions.env.ELECTRON_RUN_AS_NODE, "1");
    assert.equal(spawnOptions.env.OPENWORK_ELECTRON_REMOTE_DEBUG_PORT, undefined);
    assert.equal(payload.nukeInput.env.OPENWORK_ELECTRON_REMOTE_DEBUG_PORT, undefined);
    assert.deepEqual(payload.appArgv, []);
    assert.equal(JSON.stringify(payload).includes("do-not-write"), false);

    await rm(result.payloadPath, { force: true });
  });
});

test("nuke cleanup worker waits for parent exit, clears pending path, removes payload, and launches app", async () => {
  await withTempDir(async (root) => {
    const targetPath = path.join(root, "userData");
    await mkdir(targetPath, { recursive: true });
    await writeFile(path.join(targetPath, "marker.txt"), "delete me", "utf8");
    const pendingPath = await writePendingNuke(root, {
      paths: [targetPath],
      createdAt: "2026-07-20T00:00:00.000Z",
    });
    const parent = spawn(process.execPath, ["-e", "setTimeout(() => {}, 180)"], { stdio: "ignore" });
    const payloadPath = path.join(root, "payload.json");
    const payload = buildNukeWorkerPayload({
      parentPid: parent.pid,
      nukeInput: pendingNukeInput(root),
      appExecutablePath: process.execPath,
      appArgv: ["--remote-debugging-port=9888"],
      pendingPath,
      nowMs: Date.now(),
    });
    payload.parentWaitDeadlineAt = Date.now() + 4000;
    payload.deadlineAt = Date.now() + 6000;
    await writeFile(payloadPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    let launchedAfterParentExit = false;
    let launchedArgs = null;
    let launchEnv = {};

    const result = await runNukeCleanupWorker(payloadPath, {
      env: { ELECTRON_RUN_AS_NODE: "1", OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "9888" },
      relaunchHandleGraceMs: 0,
      spawnApp: (_command, args, options) => {
        launchedAfterParentExit = parent.exitCode !== null;
        launchedArgs = args;
        launchEnv = options.env;
        return { pid: 4321, unref: () => {} };
      },
    });

    assert.equal(result.launchPid, 4321);
    assert.equal(launchedAfterParentExit, true);
    assert.deepEqual(launchedArgs, []);
    assert.equal(launchEnv.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(launchEnv.OPENWORK_ELECTRON_REMOTE_DEBUG_PORT, undefined);
    assert.equal(await exists(targetPath), false);
    assert.equal(await exists(pendingPath), false);
    assert.equal(await exists(payloadPath), false);
    parent.kill();
  });
});

test("nuke cleanup worker still removes payload and launches app when cleanup throws", async () => {
  await withTempDir(async (root) => {
    const payloadPath = path.join(root, "payload.json");
    const payload = buildNukeWorkerPayload({
      parentPid: 0,
      nukeInput: pendingNukeInput(root),
      appExecutablePath: process.execPath,
      appArgv: [],
      pendingPath: pendingNukePath(root),
      nowMs: Date.now(),
    });
    await writeFile(payloadPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    let launched = false;

    const result = await runNukeCleanupWorker(payloadPath, {
      relaunchHandleGraceMs: 0,
      runPendingCleanup: async () => {
        throw new Error("cleanup failed");
      },
      spawnApp: () => {
        launched = true;
        return { pid: 5432, unref: () => {} };
      },
    });

    assert.equal(result.launchPid, 5432);
    assert.equal(launched, true);
    assert.equal(result.cleanup.errors[0].message, "cleanup failed");
    assert.equal(await exists(payloadPath), false);
  });
});

test("executeNukeFreshStart skips host-wide container cleanup on an isolated profile", async () => {
  await withTempDir(async (root) => {
    const runtimeManager = fakeRuntimeManager();
    let cleanedContainers = 0;
    runtimeManager.sandboxCleanupOpenworkContainers = async () => {
      cleanedContainers += 1;
      return { candidates: [], removed: [], errors: [] };
    };
    const input = { ...pendingNukeInput(root), env: { OPENWORK_DEV_MODE: "1" } };
    await mkdir(input.userDataPath, { recursive: true });

    await executeNukeFreshStart({
      app: fakeApp(input.userDataPath),
      session: fakeSession(),
      runtimeManager,
      uiControlServer: fakeUiControlServer(),
      removeWindowsBrandShortcut: async () => {},
    }, { input });

    assert.equal(cleanedContainers, 0);
    await tinyDelay();
  });
});

test("executeNukeFreshStart still cleans containers on the default profile", async () => {
  await withTempDir(async (root) => {
    const runtimeManager = fakeRuntimeManager();
    let cleanedContainers = 0;
    runtimeManager.sandboxCleanupOpenworkContainers = async () => {
      cleanedContainers += 1;
      return { candidates: [], removed: [], errors: [] };
    };
    const input = pendingNukeInput(root);
    await mkdir(input.userDataPath, { recursive: true });

    await executeNukeFreshStart({
      app: fakeApp(input.userDataPath),
      session: fakeSession(),
      runtimeManager,
      uiControlServer: fakeUiControlServer(),
      removeWindowsBrandShortcut: async () => {},
    }, { input });

    assert.equal(cleanedContainers, 1);
    await tinyDelay();
  });
});

test("executeNukeFreshStart falls back to direct relaunch when worker spawn fails", async () => {
  await withTempDir(async (root) => {
    const input = pendingNukeInput(root);
    await mkdir(input.userDataPath, { recursive: true });
    const app = fakeApp(input.userDataPath);

    const receipt = await executeNukeFreshStart({
      app,
      session: fakeSession(),
      runtimeManager: fakeRuntimeManager(),
      uiControlServer: fakeUiControlServer(),
      removeWindowsBrandShortcut: async () => {},
    }, {
      input,
      removePathWithRetry: async (targetPath) => {
        if (targetPath === input.userDataPath) return new Error("simulated Chromium lock");
        await rm(targetPath, { recursive: true, force: true });
        return null;
      },
      scheduleCleanupWorker: async () => {
        throw new Error("spawn failed");
      },
    });

    assert.equal(receipt.relaunchMode, "direct");
    assert.equal(receipt.workerScheduled, false);
    assert.ok(receipt.pendingRetry.includes(input.userDataPath));
    assert.ok(receipt.errors.some((error) => error.path === "nuke-cleanup-worker" && error.message === "spawn failed"));
    assert.equal(await exists(pendingNukePath(root)), true);
    await tinyDelay();
    assert.equal(app.relaunchCount, 1);
    assert.equal(app.quitCount, 1);
  });
});

test("executeNukeFreshStart schedules cleanup worker for pending paths", async () => {
  await withTempDir(async (root) => {
    const input = pendingNukeInput(root);
    await mkdir(input.userDataPath, { recursive: true });
    const app = fakeApp(input.userDataPath);
    let scheduled = false;

    const receipt = await executeNukeFreshStart({
      app,
      session: fakeSession(),
      runtimeManager: fakeRuntimeManager(),
      uiControlServer: fakeUiControlServer(),
      removeWindowsBrandShortcut: async () => {},
    }, {
      input,
      removePathWithRetry: async (targetPath) => {
        if (targetPath === input.userDataPath) return new Error("simulated Chromium lock");
        await rm(targetPath, { recursive: true, force: true });
        return null;
      },
      scheduleCleanupWorker: async () => {
        scheduled = true;
        return { pid: 1234, payloadPath: path.join(root, "payload.json") };
      },
    });

    assert.equal(receipt.relaunchMode, "cleanup_worker");
    assert.equal(receipt.workerScheduled, true);
    assert.equal(scheduled, true);
    assert.ok(receipt.pendingRetry.includes(input.userDataPath));
    assert.equal(await exists(pendingNukePath(root)), true);
    assert.ok(!samePath(path.dirname(pendingNukePath(root)), input.userDataPath));
    assert.ok(!pendingNukePath(root).toLowerCase().startsWith(`${input.userDataPath.toLowerCase()}${path.sep}`));
    await tinyDelay();
    assert.equal(app.relaunchCount, 0);
    assert.equal(app.quitCount, 1);
  });
});

test("executeNukeFreshStart relaunches directly when no paths remain pending", async () => {
  await withTempDir(async (root) => {
    const input = pendingNukeInput(root);
    await mkdir(input.userDataPath, { recursive: true });
    const app = fakeApp(input.userDataPath);

    const receipt = await executeNukeFreshStart({
      app,
      session: fakeSession(),
      runtimeManager: fakeRuntimeManager(),
      uiControlServer: fakeUiControlServer(),
      removeWindowsBrandShortcut: async () => {},
    }, { input });

    assert.equal(receipt.relaunchMode, "direct");
    assert.equal(receipt.workerScheduled, false);
    assert.deepEqual(receipt.pendingRetry, []);
    await tinyDelay();
    assert.equal(app.relaunchCount, 1);
    assert.equal(app.quitCount, 1);
  });
});

async function runFreshStart(root, input) {
  const app = fakeApp(input.userDataPath);
  const receipt = await executeNukeFreshStart({
    app,
    session: fakeSession(),
    runtimeManager: fakeRuntimeManager(),
    uiControlServer: fakeUiControlServer(),
    removeWindowsBrandShortcut: async () => {},
  }, { input });
  await tinyDelay();
  return receipt;
}
test("executeNukeFreshStart preserva só o bootstrap do Rocket quando preserveBootstrap é verdadeiro", async () => {
  await withTempDir(async (root) => {
    const input = { ...pendingNukeInput(root), preserveBootstrap: true };
    const bootstrapPath = path.join(input.userDataPath, "config", "desktop-bootstrap.json");
    const otherPath = path.join(input.userDataPath, "config", "other.json");
    await mkdir(path.dirname(bootstrapPath), { recursive: true });
    await writeFile(bootstrapPath, JSON.stringify({ baseUrl: "https://den.example.com", handoff: { grant: "secret" } }), "utf8");
    await writeFile(otherPath, "{}", "utf8");
    const receipt = await runFreshStart(root, input);
    assert.equal(receipt.preservedBootstrap, true);
    assert.equal(await exists(otherPath), false);
    const kept = JSON.parse(await readFile(bootstrapPath, "utf8"));
    assert.equal(kept.baseUrl, "https://den.example.com");
    assert.equal(kept.handoff, undefined);
  });
});
test("executeNukeFreshStart apaga o bootstrap do Rocket quando preserveBootstrap é falso", async () => {
  await withTempDir(async (root) => {
    const input = { ...pendingNukeInput(root), preserveBootstrap: false };
    const bootstrapPath = path.join(input.userDataPath, "config", "desktop-bootstrap.json");
    await mkdir(path.dirname(bootstrapPath), { recursive: true });
    await writeFile(bootstrapPath, JSON.stringify({ baseUrl: "https://den.example.com" }), "utf8");
    const receipt = await runFreshStart(root, input);
    assert.equal(receipt.preservedBootstrap, false);
    assert.equal(await exists(bootstrapPath), false);
    assert.equal(await exists(input.userDataPath), false);
  });
});
test("executeNukeFreshStart não toca num bootstrap explícito fora do Rocket", async () => {
  await withTempDir(async (root) => {
    const externalPath = path.join(root, "home", ".config", "openwork", "desktop-bootstrap.json");
    const input = {
      ...pendingNukeInput(root),
      env: { OPENWORK_DESKTOP_BOOTSTRAP_PATH: externalPath },
      preserveBootstrap: false,
    };
    await mkdir(path.dirname(externalPath), { recursive: true });
    await writeFile(externalPath, JSON.stringify({ baseUrl: "https://den.example.com" }), "utf8");
    await mkdir(input.userDataPath, { recursive: true });
    const receipt = await runFreshStart(root, input);
    assert.equal(receipt.preservedBootstrap, false);
    assert.equal(await exists(externalPath), true);
    assert.equal(await exists(input.userDataPath), false);
  });
});
test("o bootstrap padrão e o sentinela vêm de RocketPaths, nunca de ~/.config/openwork", () => {
  const root = path.resolve("nuke-fixture");
  const input = profileInput(root);
  const manifest = buildNukeManifest(input);
  const rocket = resolveRocketPaths({
    platform: HOST_PLATFORM,
    env: {},
    homeDir: input.homedir,
    identity: "current",
    currentUserData: input.userDataPath,
  });
  assert.ok(samePath(manifest.bootstrapPath, rocket.desktopBootstrap));
  assert.ok(samePath(manifest.preserveBootstrapPath, rocket.desktopBootstrap));
  assert.ok(rocket.isRocketOwned(rocket.resetSentinelDir));
  assert.ok(!includesPath(manifest.deletePaths, rocket.resetSentinelDir));
});
