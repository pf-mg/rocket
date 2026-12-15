import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { access, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createDownloadCaptures, downloadFileName } from "./browser-downloads.mjs";

/** @returns {any} */
function downloadItem(content = "pdf-bytes", { name = "documento.pdf", mime = "application/pdf" } = {}) {
  const item = /** @type {any} */ (new EventEmitter());
  item.savedPath = null;
  item.setSavePath = (value) => { item.savedPath = value; };
  item.getFilename = () => name;
  item.getMimeType = () => mime;
  item.getReceivedBytes = () => Buffer.byteLength(content);
  return item;
}

async function eventually(predicate, attempts = 50) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("condition was not met in time");
}

async function withStaging(run) {
  const root = await mkdtemp(path.join(tmpdir(), "rocket-download-captures-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("download names lose paths, control characters and Windows-reserved symbols", () => {
  assert.equal(downloadFileName("../../etc/passwd"), "passwd");
  assert.equal(downloadFileName("C:\\Users\\ana\\documento.pdf"), "documento.pdf");
  assert.equal(downloadFileName("relatório\u0000 final?.pdf"), "relatório_ final_.pdf");
  assert.equal(downloadFileName("   ...   "), "download");
  assert.equal(downloadFileName(""), "download");
  assert.equal(downloadFileName(undefined), "download");
  const long = `${"a".repeat(300)}.pdf`;
  const shortened = downloadFileName(long);
  assert.equal(shortened.length <= 160, true);
  assert.equal(shortened.endsWith(".pdf"), true);
});

test("a capture saves into app staging and completes on done", async () => {
  await withStaging(async (root) => {
    const captures = createDownloadCaptures({ stagingRoot: path.join(root, "staging") });
    const item = downloadItem("conteudo");
    const entry = captures.capture("tab_1", item);

    assert.equal(entry.state, "pending");
    assert.ok(item.savedPath.startsWith(path.join(root, "staging", "tab_1")));
    assert.equal(path.basename(item.savedPath).endsWith("-documento.pdf"), true);

    await writeFile(item.savedPath, "conteudo");
    item.emit("updated", {}, "progressing");
    assert.equal(entry.bytes, Buffer.byteLength("conteudo"));
    item.emit("done", {}, "completed");

    assert.equal(entry.state, "completed");
    assert.equal(captures.latest("tab_1"), entry);
    assert.equal(captures.count("tab_1"), 1);
    assert.equal(await captures.wait(entry, 10), entry);
  });
});

test("a pending capture times out without pretending it completed", async () => {
  await withStaging(async (root) => {
    const captures = createDownloadCaptures({ stagingRoot: path.join(root, "staging") });
    const entry = captures.capture("tab_1", downloadItem());
    assert.equal(await captures.wait(entry, 5), null);
    assert.equal(entry.state, "pending");
  });
});

test("a failed capture is removed and stays reported so the save names the failure", async () => {
  await withStaging(async (root) => {
    const captures = createDownloadCaptures({ stagingRoot: path.join(root, "staging") });
    const item = downloadItem("partial");
    const failed = captures.capture("tab_1", item);
    await writeFile(failed.path, "partial");
    item.emit("done", {}, "interrupted");
    await eventually(async () => access(failed.path).then(() => false, () => true));

    assert.equal(failed.state, "failed");
    assert.equal(captures.latest("tab_1"), failed, "the result reports the failed download instead of another one");
  });
});

test("delivery and tab cleanup remove staged bytes but keep the count for navigation detection", async () => {
  await withStaging(async (root) => {
    const captures = createDownloadCaptures({ stagingRoot: path.join(root, "staging") });
    const firstItem = downloadItem("bytes");
    const entry = captures.capture("tab_1", firstItem);
    await writeFile(entry.path, "bytes");
    firstItem.emit("done", {}, "completed");

    captures.deliver(entry);
    await eventually(async () => access(entry.path).then(() => false, () => true));
    assert.equal(captures.latest("tab_1"), null);
    assert.equal(captures.count("tab_1"), 1);

    const secondItem = downloadItem("bytes2");
    const second = captures.capture("tab_1", secondItem);
    await writeFile(second.path, "bytes2");
    secondItem.emit("done", {}, "completed");
    await captures.discardTab("tab_1");
    await eventually(async () => access(second.path).then(() => false, () => true));
    assert.equal(captures.count("tab_1"), 0);
    assert.deepEqual(await readdir(path.join(root, "staging")).catch(() => []), []);
  });
});

test("the staging root must be absolute", () => {
  assert.throws(() => createDownloadCaptures({ stagingRoot: "relative/staging" }), /absolute/);
});
