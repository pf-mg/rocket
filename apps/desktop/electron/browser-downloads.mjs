// Downloads started by the embedded browser are captured in an app-owned
// staging directory instead of prompting the person with a save dialog. The
// capture is only kept for tabs the agent drives; a tab the person opened keeps
// the native Electron behavior. Nothing here reads a page or a cookie: it only
// names a download and follows its Electron DownloadItem to completion.
import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const FALLBACK_NAME = "download";
const MAX_NAME_LENGTH = 160;
// Path separators, control characters and characters Windows refuses in a
// filename. The original name is page-controlled, so it is never trusted.
const UNSAFE_NAME = /[\u0000-\u001f\u007f/\\:*?"<>|]/g;

/** @param {unknown} value */
export function downloadFileName(value) {
  const raw = typeof value === "string" ? value : "";
  const base = raw.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = base.replace(UNSAFE_NAME, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  if (!cleaned) return FALLBACK_NAME;
  if (cleaned.length <= MAX_NAME_LENGTH) return cleaned;
  const extension = path.extname(cleaned).slice(0, 16);
  return `${cleaned.slice(0, MAX_NAME_LENGTH - extension.length)}${extension}`;
}

function tabDirectoryName(tabId) {
  const cleaned = String(tabId ?? "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120);
  return cleaned || "tab";
}

function receivedBytes(item) {
  try {
    const value = Number(item.getReceivedBytes?.());
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

/**
 * Per-tab capture bookkeeping. A capture is created synchronously inside the
 * Electron `will-download` event so `setSavePath` is set before any byte is
 * written; completion is reported through a promise the save tool can await.
 *
 * @param {{ stagingRoot: string, maxPerTab?: number }} options
 */
export function createDownloadCaptures({ stagingRoot, maxPerTab = 4 }) {
  if (typeof stagingRoot !== "string" || !path.isAbsolute(stagingRoot)) {
    throw new Error("Download staging root must be absolute.");
  }
  const retained = Math.max(1, Math.trunc(maxPerTab) || 4);
  /** @type {Map<string, any[]>} */
  const byTab = new Map();

  function entriesFor(tabId) {
    return byTab.get(tabId) ?? [];
  }

  function forget(entry) {
    entry.delivered = true;
    void rm(entry.path, { force: true }).catch(() => undefined);
  }

  function trim(entries) {
    while (entries.length > retained) {
      // Delivered captures go first; a pending download is never dropped from
      // tracking while its file is still being written.
      let index = entries.findIndex((entry) => entry.delivered);
      if (index === -1) index = entries.findIndex((entry) => entry.state !== "pending");
      if (index === -1) break;
      const [oldest] = entries.splice(index, 1);
      forget(oldest);
    }
  }

  /**
   * Start capturing one DownloadItem. Returns the capture record; the item
   * saves into app staging until the agent places it in a workspace path.
   * @param {string} tabId
   * @param {any} item Electron DownloadItem
   */
  function capture(tabId, item) {
    if (typeof item?.setSavePath !== "function") throw new Error("A download item is required.");
    const id = `dl_${randomUUID()}`;
    const name = downloadFileName(item.getFilename?.());
    const directory = path.join(stagingRoot, tabDirectoryName(tabId));
    mkdirSync(directory, { recursive: true });
    const savePath = path.join(directory, `${id}-${name}`);
    item.setSavePath(savePath);
    const entry = {
      id,
      tabId,
      name,
      mime: String(item.getMimeType?.() ?? ""),
      bytes: 0,
      state: "pending",
      path: savePath,
      delivered: false,
      settle: /** @type {(value?: any) => void} */ (() => {}),
      finished: /** @type {Promise<any>} */ (Promise.resolve(null)),
    };
    entry.finished = new Promise((resolve) => { entry.settle = resolve; });
    const entries = entriesFor(tabId);
    entries.push(entry);
    byTab.set(tabId, entries);
    trim(entries);
    item.on?.("updated", (_event, state) => {
      entry.bytes = receivedBytes(item);
      if (state === "interrupted") entry.state = "failed";
    });
    item.once?.("done", (_event, state) => {
      entry.bytes = receivedBytes(item);
      entry.state = state === "completed" ? "completed" : state === "cancelled" ? "cancelled" : "failed";
      // A file that did not complete is never handed to the agent.
      if (entry.state !== "completed") void rm(entry.path, { force: true }).catch(() => undefined);
      entry.settle(entry);
    });
    return entry;
  }

  /** Newest capture that has not been delivered to the workspace yet. */
  function latest(tabId) {
    const entries = entriesFor(tabId);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      if (!entries[index].delivered) return entries[index];
    }
    return null;
  }

  /** How many downloads this tab produced; a navigation error uses the delta. */
  function count(tabId) {
    return entriesFor(tabId).length;
  }

  /**
   * Wait for a capture to stop being pending, bounded by a timeout and the
   * caller's abort signal. Returns null when it did not finish in time.
   */
  async function wait(entry, timeoutMs = 30_000, signal = undefined) {
    if (!entry || entry.state !== "pending") return entry ?? null;
    let timer = null;
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, Math.trunc(timeoutMs) || 0));
    });
    const aborted = signal
      ? new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        })
      : null;
    try {
      return await (aborted ? Promise.race([entry.finished, timedOut, aborted]) : Promise.race([entry.finished, timedOut]));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** The agent received the bytes; staging no longer needs its copy. */
  function deliver(entry) {
    if (!entry) return;
    forget(entry);
  }

  async function discardTab(tabId) {
    const entries = byTab.get(tabId) ?? [];
    byTab.delete(tabId);
    await Promise.all(entries.map((entry) => {
      entry.delivered = true;
      return rm(entry.path, { force: true }).catch(() => undefined);
    }));
    await rm(path.join(stagingRoot, tabDirectoryName(tabId)), { recursive: true, force: true }).catch(() => undefined);
  }

  async function discardAll() {
    const tabs = [...byTab.keys()];
    await Promise.all(tabs.map((tabId) => discardTab(tabId)));
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
  }

  return { capture, latest, count, wait, deliver, discardTab, discardAll };
}
