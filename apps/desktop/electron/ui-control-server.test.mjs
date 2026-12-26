import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createUiControlServer } from "./ui-control-server.mjs";

test("UI control commands never activate the desktop window implicitly", async () => {
  const source = await readFile(new URL("./ui-control-server.mjs", import.meta.url), "utf8");

  assert.match(source, /webContents\.executeJavaScript/);
  assert.doesNotMatch(source, /\bwin\.(?:show|restore|focus)\(/);
});

test("UI control failures are logged locally without exposing exception details", async () => {
  const userData = await mkdtemp(path.join(os.tmpdir(), "openwork-ui-control-"));
  const failure = new Error("private renderer failure");
  const logged = [];
  const originalConsoleError = console.error;
  console.error = (...args) => logged.push(args);
  const server = createUiControlServer({
    app: { getPath: () => userData },
    appName: "OpenWork",
    appIdentifier: "com.differentai.openwork",
    getWindow: async () => { throw failure; },
  });

  try {
    await server.start();
    const discovery = JSON.parse(await readFile(path.join(userData, "openwork-ui-control.json"), "utf8"));
    const response = await fetch(`${discovery.baseUrl}/snapshot`, {
      headers: { Authorization: `Bearer ${discovery.token}` },
    });
    const payload = await response.json();

    assert.equal(response.status, 500);
    assert.deepEqual(payload, { ok: false, error: "Rocket UI control request failed." });
    assert.equal(logged[0]?.[0], "[ui-control] request failed");
    assert.equal(logged[0]?.[1], failure);
    assert.doesNotMatch(JSON.stringify(payload), /private renderer failure/);
  } finally {
    await server.stop();
    console.error = originalConsoleError;
    await rm(userData, { recursive: true, force: true });
  }
});

test("browser task bridge requires the per-launch token and forwards the conversation", async () => {
  const userData = await mkdtemp(path.join(os.tmpdir(), "rocket-browser-bridge-"));
  const requests = [];
  const server = createUiControlServer({
    app: { getPath: () => userData }, appName: "Rocket", appIdentifier: "rocket",
    getWindow: async () => null,
    browserTask: async (request) => { requests.push(request); return { ok: true, tabId: "tab-1" }; },
  });
  try {
    await server.start();
    const discovery = JSON.parse(await readFile(path.join(userData, "openwork-ui-control.json"), "utf8"));
    const body = JSON.stringify({ sessionId: "A", operation: "open", args: { url: "https://example.com" } });
    const denied = await fetch(`${discovery.baseUrl}/browser/task`, { method: "POST", body });
    assert.equal(denied.status, 401);
    assert.equal(requests.length, 0);
    const allowed = await fetch(`${discovery.baseUrl}/browser/task`, {
      method: "POST", headers: { Authorization: `Bearer ${discovery.token}`, "Content-Type": "application/json" }, body,
    });
    assert.deepEqual(await allowed.json(), { ok: true, tabId: "tab-1" });
    assert.equal(requests[0].sessionId, "A");
  } finally {
    await server.stop();
    await rm(userData, { recursive: true, force: true });
  }
});

test("browser scope bridge reports the conversation's choice without a way to change it", async () => {
  const userData = await mkdtemp(path.join(os.tmpdir(), "rocket-browser-scope-"));
  const server = createUiControlServer({
    app: { getPath: () => userData }, appName: "Rocket", appIdentifier: "rocket",
    getWindow: async () => null,
    browserScope: (sessionId) => (sessionId === "parent" ? "external" : "builtin"),
  });
  try {
    await server.start();
    const discovery = JSON.parse(await readFile(path.join(userData, "openwork-ui-control.json"), "utf8"));
    const ask = async (body, token = discovery.token) => fetch(`${discovery.baseUrl}/browser/scope`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal((await ask({ sessionIds: ["parent"] }, "wrong")).status, 401);
    assert.deepEqual(await (await ask({ sessionIds: ["child", "parent"] })).json(), { ok: true, scope: "external" });
    assert.deepEqual(await (await ask({ sessionIds: ["child"], scope: "external" })).json(), { ok: true, scope: "builtin" });
    assert.deepEqual(await (await ask({})).json(), { ok: true, scope: "builtin" });
  } finally {
    await server.stop();
    await rm(userData, { recursive: true, force: true });
  }
});
