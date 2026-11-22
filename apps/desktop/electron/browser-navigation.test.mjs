import assert from "node:assert/strict";
import test from "node:test";
import { deferBrowserStop } from "./browser-navigation.mjs";

test("navigation stop runs after the callback and only for the original live navigation", async () => {
  let stopped = 0;
  let current = true;
  const contents = { isDestroyed: () => false, stop: () => { stopped++; } };
  deferBrowserStop(contents, () => current);
  assert.equal(stopped, 0);
  current = false;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, 0);
  current = true;
  deferBrowserStop(contents, () => current);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, 1);
});
