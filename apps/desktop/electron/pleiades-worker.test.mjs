// @ts-nocheck
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import {
  WORKER_PIPE_PATH,
  buildElevatedCommand,
  createPleiadesWorker,
  normalizeWorkerUrl,
  resolveLocalApiPath,
} from "./pleiades-worker.mjs";

const SERVER = "https://pleiades.example.test:4001";
const CODE = "pld_rc_TestCode0123456789";

// Opaque stand-in: the certificate check is a fake in these tests.
const FAKE_CA_PEM = "fake-platform-ca-pem";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function fakeFetcher(files) {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(String(url));
    const path = new URL(url).pathname;
    const body = files[path];
    if (body === undefined) return new Response("", { status: 404 });
    return new Response(body, { status: 200 });
  };
  return { fetcher, calls };
}

function fakeSpawn({ exitCode = 0, stdout = "" } = {}) {
  const runs = [];
  const spawn = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    runs.push({ command, args, options });
    setImmediate(() => {
      if (stdout) child.stdout.emit("data", stdout);
      child.emit("close", exitCode);
    });
    return child;
  };
  return { spawn, runs };
}

function installDeps(overrides = {}) {
  const script = "Write-Output 'installer'\n";
  const files = {
    "/worker-bundles/manifest.json": JSON.stringify({
      version: "1.2.0",
      installers: [{ file: "install.ps1", sha256: sha256(script), size: Buffer.byteLength(script) }],
    }),
    "/install.ps1": script,
  };
  const { fetcher, calls } = fakeFetcher(files);
  const { spawn, runs } = fakeSpawn();
  const written = [];
  const removed = [];
  const checks = [];
  const deps = {
    fetcher,
    getPlatformCa: () => ({ host: "pleiades.example.test", extraRootPem: FAKE_CA_PEM }),
    verifyCertificate: async (input) => { checks.push(input); return { authorized: true }; },
    platform: "win32",
    env: { PATH: "x" },
    workDir: "work",
    spawn,
    writeScript: async (file, bytes) => { written.push({ file, bytes: bytes.toString("utf8") }); },
    removeDir: async (dir) => { removed.push(dir); },
    ...overrides,
  };
  return { deps, calls, runs, written, removed, script, files, checks };
}

test("system mode returns the elevated command and runs nothing", async () => {
  const { deps, calls, runs } = installDeps();
  const result = await createPleiadesWorker(deps).install({ serverUrl: SERVER, mode: "system", code: CODE });
  assert.equal(result.mode, "system");
  assert.match(result.command, /-Mode system/);
  assert.ok(!result.command.includes(CODE));
  assert.equal(calls.length, 0);
  assert.equal(runs.length, 0);
});

test("user mode checks the hash, runs the installer from a file and keeps the code in the environment", async () => {
  const { deps, calls, runs, written, removed } = installDeps();
  const result = await createPleiadesWorker(deps).install({ serverUrl: SERVER, code: CODE });
  assert.equal(result.mode, "user");
  assert.equal(result.exitCode, 0);
  assert.deepEqual(calls, [`${SERVER}/worker-bundles/manifest.json`, `${SERVER}/install.ps1`]);
  assert.equal(runs.length, 1);
  const [run] = runs;
  assert.equal(run.command, "powershell.exe");
  assert.equal(run.args[run.args.indexOf("-File") + 1], written[0].file);
  assert.equal(run.args[run.args.indexOf("-Mode") + 1], "user");
  assert.equal(run.options.env.PLEIADES_CODE, CODE);
  assert.equal(run.options.shell, false);
  assert.ok(!run.args.some((arg) => arg.includes(CODE)));
  assert.ok(!written[0].file.includes(CODE) && !written[0].bytes.includes(CODE));
  assert.equal(removed.length, 1);
});

test("a trusted gateway certificate is checked against the Platform_CA before the first download", async () => {
  const { deps, calls, checks } = installDeps();
  const order = [];
  const verifyCertificate = async (input) => { order.push(`verify:${calls.length}`); return deps.verifyCertificate(input); };
  await createPleiadesWorker({ ...deps, verifyCertificate }).install({ serverUrl: SERVER, code: CODE });
  assert.deepEqual(order, ["verify:0"]);
  assert.deepEqual(checks, [{ host: "pleiades.example.test", port: 4001, caPem: FAKE_CA_PEM }]);
  assert.equal(calls.length, 2);
});

test("an untrusted certificate is refused before any download and nothing runs", async () => {
  const { deps, calls, runs, written } = installDeps({
    verifyCertificate: async () => { throw Object.assign(new Error("x"), { code: "SELF_SIGNED_CERT_IN_CHAIN" }); },
  });
  await assert.rejects(
    createPleiadesWorker(deps).install({ serverUrl: SERVER, code: CODE }),
    (error) => {
      assert.equal(error.code, "certificate_untrusted");
      assert.match(error.message, /reason=SELF_SIGNED_CERT_IN_CHAIN/);
      return true;
    },
  );
  assert.equal(calls.length, 0);
  assert.equal(runs.length, 0);
  assert.equal(written.length, 0);
});

test("without a configured Platform_CA, or for another host, the install is refused before any download", async () => {
  for (const [getPlatformCa, code] of [
    [undefined, "platform_ca_missing"],
    [() => ({ host: "pleiades.example.test", extraRootPem: "" }), "platform_ca_missing"],
    [() => ({ host: "other.example.test", extraRootPem: FAKE_CA_PEM }), "platform_ca_host_mismatch"],
  ]) {
    const { deps, calls, runs, checks } = installDeps({ getPlatformCa });
    await assert.rejects(createPleiadesWorker(deps).install({ serverUrl: SERVER, code: CODE }), { code });
    assert.equal(calls.length, 0);
    assert.equal(runs.length, 0);
    assert.equal(checks.length, 0);
  }
});

test("the execution policy bypass is only on the child command line", async () => {
  const { deps, runs } = installDeps();
  await createPleiadesWorker(deps).install({ serverUrl: SERVER, code: CODE });
  const args = runs[0].args;
  assert.equal(args[args.indexOf("-ExecutionPolicy") + 1], "Bypass");
  assert.ok(args.indexOf("-ExecutionPolicy") < args.indexOf("-File"));
  assert.ok(!Object.keys(runs[0].options.env).some((key) => /PSExecutionPolicyPreference/i.test(key)));
});

test("a hash mismatch aborts before writing or running anything and reports both hashes", async () => {
  const { deps, runs, written, files } = installDeps();
  files["/install.ps1"] = "Write-Output 'tampered'\n";
  await assert.rejects(
    createPleiadesWorker(deps).install({ serverUrl: SERVER, code: CODE }),
    (error) => {
      assert.equal(error.code, "hash_mismatch");
      assert.match(error.message, new RegExp(`expected=${sha256("Write-Output 'installer'\n")}`));
      assert.match(error.message, new RegExp(`actual=${sha256("Write-Output 'tampered'\n")}`));
      assert.ok(!error.message.includes(CODE));
      return true;
    },
  );
  assert.equal(runs.length, 0);
  assert.equal(written.length, 0);
});

test("a manifest without the installer hash aborts", async () => {
  const { deps, runs, files } = installDeps();
  files["/worker-bundles/manifest.json"] = JSON.stringify({ version: "1.2.0", bundles: [] });
  await assert.rejects(
    createPleiadesWorker(deps).install({ serverUrl: SERVER, code: CODE }),
    { code: "manifest_missing_installer" },
  );
  assert.equal(runs.length, 0);
});

test("a failed installer reports the exit code and never echoes the code", async () => {
  const { deps } = installDeps();
  const { spawn } = fakeSpawn({ exitCode: 3, stdout: `registering with ${CODE}` });
  await assert.rejects(
    createPleiadesWorker({ ...deps, spawn }).install({ serverUrl: SERVER, code: CODE }),
    (error) => {
      assert.equal(error.code, "install_failed");
      assert.match(error.message, /exit=3/);
      assert.ok(!JSON.stringify(error.details).includes(CODE));
      return true;
    },
  );
});

test("rejects non-https URLs and malformed codes", async () => {
  assert.throws(() => normalizeWorkerUrl("http://pleiades.example.test:4001"), { code: "invalid_url" });
  assert.throws(() => normalizeWorkerUrl("https://user:pw@pleiades.example.test"), { code: "invalid_url" });
  assert.throws(() => normalizeWorkerUrl("https://pleiades.example.test/x"), { code: "invalid_url" });
  assert.equal(normalizeWorkerUrl(`${SERVER}/`), SERVER);
  const { deps } = installDeps();
  await assert.rejects(
    createPleiadesWorker(deps).install({ serverUrl: SERVER, code: "short; rm -rf" }),
    { code: "invalid_code" },
  );
});

test("Local_API address follows the platform", () => {
  assert.equal(resolveLocalApiPath({ platform: "win32", env: {} }), WORKER_PIPE_PATH);
  assert.equal(
    resolveLocalApiPath({ platform: "linux", env: { XDG_RUNTIME_DIR: "/run/user/1000" } }),
    "/run/user/1000/pleiades-worker.sock",
  );
  assert.equal(resolveLocalApiPath({ platform: "darwin", env: {} }), null);
  assert.match(buildElevatedCommand({ platform: "linux", serverUrl: SERVER }), /--mode system/);
});

function fakeLocalApi(replies) {
  const requests = [];
  const connect = (target) => {
    const socket = new EventEmitter();
    socket.target = target;
    socket.setEncoding = () => {};
    socket.destroy = () => {};
    socket.write = (line) => {
      const request = JSON.parse(line);
      assert.ok(line.endsWith("\n"));
      requests.push(request);
      const reply = replies[request.op];
      setImmediate(() => socket.emit("data", `${JSON.stringify(reply)}\n`));
    };
    setImmediate(() => socket.emit("connect"));
    return socket;
  };
  return { connect, requests };
}

test("status reads status and models from the Local_API", async () => {
  const api = fakeLocalApi({
    status: { ok: true, result: { connected: true, paused: false } },
    models: { ok: true, result: [{ name: "model-a", runtime: "ollama" }] },
  });
  const { deps } = installDeps();
  const result = await createPleiadesWorker({ ...deps, connect: api.connect }).status();
  assert.equal(result.state, "available");
  assert.equal(result.status.connected, true);
  assert.deepEqual(result.models, [{ name: "model-a", runtime: "ollama" }]);
  assert.deepEqual(api.requests, [{ op: "status" }, { op: "models" }]);
});

test("pause and resume send the documented requests; bad durations never reach the socket", async () => {
  const api = fakeLocalApi({
    pause: { ok: true, result: { paused: true } },
    resume: { ok: true, result: { ended: true } },
  });
  const { deps } = installDeps();
  const worker = createPleiadesWorker({ ...deps, connect: api.connect });
  await worker.pause({ duration: "1h" });
  await worker.resume();
  await assert.rejects(worker.pause({ duration: "1h; x" }), { code: "invalid_duration" });
  assert.deepEqual(api.requests, [{ op: "pause", duration: "1h" }, { op: "resume" }]);
});

test("status is unavailable when no Worker listens", async () => {
  const connect = () => {
    const socket = new EventEmitter();
    socket.setEncoding = () => {};
    socket.destroy = () => {};
    setImmediate(() => socket.emit("error", Object.assign(new Error("gone"), { code: "ENOENT" })));
    return socket;
  };
  const { deps } = installDeps();
  const result = await createPleiadesWorker({ ...deps, connect }).status();
  assert.equal(result.state, "unavailable");
  assert.equal(result.status, null);
});

test("a refused reply is an error", async () => {
  const api = fakeLocalApi({ resume: { ok: false, error: "server_refused" } });
  const { deps } = installDeps();
  await assert.rejects(
    createPleiadesWorker({ ...deps, connect: api.connect }).resume(),
    { code: "local_api_refused" },
  );
});

test("a size that differs from the manifest aborts before writing or running", async () => {
  const { deps, runs, written, files } = installDeps();
  const script = "Write-Output 'installer'\n";
  files["/worker-bundles/manifest.json"] = JSON.stringify({
    version: "1.2.0",
    installers: [{ file: "install.ps1", sha256: sha256(script), size: Buffer.byteLength(script) + 1 }],
  });
  await assert.rejects(
    createPleiadesWorker(deps).install({ serverUrl: SERVER, code: CODE }),
    { code: "hash_mismatch" },
  );
  assert.equal(runs.length, 0);
  assert.equal(written.length, 0);
});

test("a failed download aborts without running anything", async () => {
  const { deps, runs, files } = installDeps();
  delete files["/install.ps1"];
  await assert.rejects(
    createPleiadesWorker(deps).install({ serverUrl: SERVER, code: CODE }),
    { code: "download_failed" },
  );
  assert.equal(runs.length, 0);
});

test("on Linux the installer runs with bash, a file argument and user mode only", async () => {
  const script = "echo installer\n";
  const files = {
    "/worker-bundles/manifest.json": JSON.stringify({
      installers: [{ file: "install.sh", sha256: sha256(script), size: Buffer.byteLength(script) }],
    }),
    "/install.sh": script,
  };
  const { fetcher } = fakeFetcher(files);
  const { spawn, runs } = fakeSpawn();
  const written = [];
  const worker = createPleiadesWorker({
    fetcher, spawn, platform: "linux", env: {}, workDir: "work",
    getPlatformCa: () => ({ host: "pleiades.example.test", extraRootPem: FAKE_CA_PEM }),
    verifyCertificate: async () => ({ authorized: true }),
    writeScript: async (file) => { written.push(file); },
    removeDir: async () => {},
  });
  await worker.install({ serverUrl: SERVER, code: CODE });
  assert.equal(runs[0].command, "bash");
  assert.equal(runs[0].args[0], written[0]);
  assert.equal(runs[0].args[runs[0].args.indexOf("--mode") + 1], "user");
  assert.equal(runs[0].options.env.PLEIADES_CODE, CODE);
  assert.ok(!runs[0].args.some((arg) => arg.includes(CODE)));
});

test("the code is scrubbed from output on success, never reaches the console and the work dir is removed on failure", async () => {
  const logged = [];
  const originals = {};
  for (const name of ["log", "info", "warn", "error", "debug"]) {
    originals[name] = console[name];
    console[name] = (...parts) => { logged.push(parts.join(" ")); };
  }
  try {
    const ok = installDeps();
    const okSpawn = fakeSpawn({ stdout: `code ${CODE} accepted` });
    const result = await createPleiadesWorker({ ...ok.deps, spawn: okSpawn.spawn })
      .install({ serverUrl: SERVER, code: CODE });
    assert.ok(!result.output.includes(CODE));
    assert.match(result.output, /accepted/);

    const bad = installDeps();
    const badSpawn = fakeSpawn({ exitCode: 1, stdout: CODE });
    await assert.rejects(
      createPleiadesWorker({ ...bad.deps, spawn: badSpawn.spawn }).install({ serverUrl: SERVER, code: CODE }),
      (error) => !error.message.includes(CODE),
    );
    assert.equal(bad.removed.length, 1);
  } finally {
    Object.assign(console, originals);
  }
  assert.ok(!logged.some((line) => line.includes(CODE)));
});

test("a child that cannot start reports spawn_failed without the code", async () => {
  const { deps } = installDeps();
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => child.emit("error", new Error(`ENOENT ${CODE}`)));
    return child;
  };
  await assert.rejects(
    createPleiadesWorker({ ...deps, spawn }).install({ serverUrl: SERVER, code: CODE }),
    (error) => error.code === "spawn_failed" && !error.message.includes(CODE),
  );
});

test("status keeps the Worker state when the models request fails", async () => {
  const api = fakeLocalApi({
    status: { ok: true, result: { connected: false, paused: true } },
    models: { ok: false, error: "x" },
  });
  const { deps } = installDeps();
  const result = await createPleiadesWorker({ ...deps, connect: api.connect }).status();
  assert.equal(result.state, "available");
  assert.equal(result.status.paused, true);
  assert.equal(result.models, null);
});
