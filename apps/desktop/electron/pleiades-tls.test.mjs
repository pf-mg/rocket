import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import {
  createPleiadesTlsStore,
  createPleiadesVerifyProc,
  pleiadesHostFromUrl,
  validateExtraRootPem,
} from "./pleiades-tls.mjs";
import { generateChain } from "./testdata/chain-repair/generate.mjs";

// Certificates and keys are generated at run time; nothing is committed.
const chain = generateChain();
const otherChain = generateChain();
const AUTHORITY_INVALID = { verificationResult: "net::ERR_CERT_AUTHORITY_INVALID", errorCode: -202 };
const CHROMIUM = -3;
const FAIL = -2;

const tempDirs = [];
async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), "rocket-pleiades-tls-"));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

function request(host, leaf = chain) {
  return {
    ...AUTHORITY_INVALID,
    hostname: host,
    certificate: { data: leaf.leafPem, issuerCert: { data: leaf.intermediatePem } },
  };
}
const run = (proc, req) => new Promise((resolve) => proc(req, resolve));

test("validateExtraRootPem accepts certificates and an empty value", () => {
  assert.deepEqual(validateExtraRootPem("  "), { ok: true, pem: "", certificates: [] });
  const one = validateExtraRootPem(chain.rootPem);
  assert.equal(one.ok, true);
  assert.equal(one.certificates.length, 1);
  const two = validateExtraRootPem(`${chain.rootPem}\n${chain.intermediatePem}`);
  assert.equal(two.ok && two.certificates.length, 2);
});

test("validateExtraRootPem rejects private keys, even next to a certificate", () => {
  const privateKey = generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "pem" });
  assert.deepEqual(validateExtraRootPem(privateKey), { ok: false, code: "private_key" });
  assert.deepEqual(validateExtraRootPem(`${chain.rootPem}\n${privateKey}`), { ok: false, code: "private_key" });
  assert.deepEqual(validateExtraRootPem(chain.leafKey), { ok: false, code: "private_key" });
  assert.equal(validateExtraRootPem(`-----BEGIN ${"RSA PRIVATE"} KEY-----\nabc\n-----END ${"RSA PRIVATE"} KEY-----`).code, "private_key");
});

test("validateExtraRootPem rejects other text and malformed certificates", () => {
  assert.equal(validateExtraRootPem("hello").code, "not_certificate");
  assert.equal(validateExtraRootPem(`${chain.rootPem}\nstray text`).code, "not_certificate");
  assert.equal(validateExtraRootPem("-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----").code, "invalid_certificate");
  assert.equal(validateExtraRootPem("x".repeat(70_000)).code, "too_large");
});

test("pleiadesHostFromUrl extracts the host", () => {
  assert.equal(pleiadesHostFromUrl("https://Pleiades.Example.org:4000/v1"), "pleiades.example.org");
  assert.equal(pleiadesHostFromUrl("pleiades.example.org"), "pleiades.example.org");
  assert.equal(pleiadesHostFromUrl(""), "");
});

test("store persists, reloads and refuses invalid input without changing state", async () => {
  const dir = await tempDir();
  const filePath = path.join(dir, "pleiades-tls.json");
  const store = createPleiadesTlsStore({ filePath });
  assert.equal(store.get().extraRootPem, "");

  await assert.rejects(store.set({ serverUrl: "https://localhost", extraRootPem: chain.leafKey }), /pleiades_tls_private_key/);
  await assert.rejects(store.set({ serverUrl: "", extraRootPem: chain.rootPem }), /pleiades_tls_server_required/);
  assert.equal(store.get().extraRootPem, "");

  const saved = await store.set({ serverUrl: "https://localhost:4000", extraRootPem: chain.rootPem });
  assert.equal(saved.host, "localhost");
  assert.match(await readFile(filePath, "utf8"), /BEGIN CERTIFICATE/);
  assert.equal(createPleiadesTlsStore({ filePath }).get().extraRootPem, saved.extraRootPem);

  // A hand-edited file holding a private key is ignored on load.
  await writeFile(filePath, JSON.stringify({ serverUrl: "https://localhost", extraRootPem: chain.leafKey }));
  assert.equal(createPleiadesTlsStore({ filePath }).get().extraRootPem, "");
});

test("childEnv sets NODE_EXTRA_CA_CERTS to system roots plus the extra root", async () => {
  const dir = await tempDir();
  const store = createPleiadesTlsStore({ filePath: path.join(dir, "pleiades-tls.json") });
  assert.deepEqual(await store.childEnv({ userDataDir: dir }), {});

  await store.set({ serverUrl: "https://localhost", extraRootPem: chain.rootPem });
  const systemPath = path.join(dir, "system-ca-bundle.pem");
  await writeFile(systemPath, otherChain.rootPem);
  const env = await store.childEnv({ userDataDir: dir, systemBundlePath: systemPath });
  const bundle = await readFile(env.NODE_EXTRA_CA_CERTS, "utf8");
  assert.equal((bundle.match(/BEGIN CERTIFICATE/g) ?? []).length, 2);
  assert.doesNotMatch(bundle, /PRIVATE KEY/);
});

test("verify procedure trusts the extra root for the Pleiades host only", async () => {
  const settings = { serverUrl: "https://localhost", host: "localhost", extraRootPem: validateExtraRootPem(chain.rootPem).pem };
  const proc = createPleiadesVerifyProc({
    getSettings: () => settings,
    fallback: (_request, callback) => callback(CHROMIUM),
  });
  assert.equal(await run(proc, request("localhost")), 0);
  // Same certificate presented for another host: not trusted.
  assert.equal(await run(proc, request("other.test")), CHROMIUM);
  // Pleiades host with a chain that does not end at the extra root.
  // Final error: no "continue anyway" (-2), host and reason reported.
  assert.equal(await run(proc, request("localhost", otherChain)), FAIL);
});

test("verify procedure delegates everything when no Pleiades host is set", async () => {
  const proc = createPleiadesVerifyProc({
    getSettings: () => ({ serverUrl: "", host: "", extraRootPem: "" }),
    fallback: (_request, callback) => callback(CHROMIUM),
  });
  assert.equal(await run(proc, request("localhost")), CHROMIUM);
});

test("certificate error for the Pleiades host is final and reports host and reason", async () => {
  const errors = [];
  const proc = createPleiadesVerifyProc({
    getSettings: () => ({ serverUrl: "https://localhost", host: "localhost", extraRootPem: "" }),
    fallback: (_request, callback) => callback(CHROMIUM),
    onFinalError: (error) => errors.push(error),
  });
  assert.equal(await run(proc, request("localhost")), FAIL);
  assert.deepEqual(errors, [{ host: "localhost", reason: "ERR_CERT_AUTHORITY_INVALID" }]);
  // Other hosts keep the Chromium decision and report nothing.
  assert.equal(await run(proc, request("other.test")), CHROMIUM);
  // A certificate Chromium accepts is not an error.
  assert.equal(await run(proc, { hostname: "localhost", verificationResult: "OK", errorCode: 0 }), CHROMIUM);
  assert.equal(errors.length, 1);
});
