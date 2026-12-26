// Where the agent of each conversation may browse. The default is Rocket's
// built-in browser only; the person can allow an external browser from the
// conversation, and that choice applies to the agent's next action.
//
// The file is app-owned, outside any workspace. Agents can read a
// conversation's scope through the UI bridge, but only the person's window can
// change it.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** @typedef {"builtin" | "external"} BrowserScope */

const MAX_EXTERNAL_SESSIONS = 500;

/** @param {unknown} value */
function sessionKey(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** @param {{ filePath?: string | null, log?: (message: string, error: unknown) => void }} [options] */
export function createBrowserScopeStore({ filePath = null, log = (message, error) => console.warn(message, error) } = {}) {
  /** Conversations allowed to use an external browser, oldest first. @type {Set<string>} */
  const external = new Set();
  if (filePath) {
    try {
      const saved = JSON.parse(readFileSync(filePath, "utf8"));
      for (const id of Array.isArray(saved?.external) ? saved.external : []) {
        if (sessionKey(id)) external.add(sessionKey(id));
      }
    } catch (error) {
      // An unreadable file keeps the restrictive default for every conversation.
      if (error?.code !== "ENOENT") log("[browser-scope] saved choices could not be read", error);
    }
  }

  function persist() {
    if (!filePath) return;
    const temp = `${filePath}.${process.pid}.tmp`;
    try {
      mkdirSync(path.dirname(filePath), { recursive: true });
      writeFileSync(temp, `${JSON.stringify({ version: 1, external: [...external] }, null, 2)}\n`, "utf8");
      renameSync(temp, filePath);
    } catch (error) {
      log("[browser-scope] choice could not be saved; it lasts until the app closes", error);
    }
  }

  return {
    /** @param {unknown} sessionId @returns {BrowserScope} */
    get(sessionId) {
      return external.has(sessionKey(sessionId)) ? "external" : "builtin";
    },
    /** @param {unknown} sessionId @param {unknown} scope @returns {BrowserScope} */
    set(sessionId, scope) {
      const id = sessionKey(sessionId);
      if (!id) throw new Error("A conversation is required to change where it browses.");
      if (scope !== "builtin" && scope !== "external") throw new Error("Unknown browser scope.");
      external.delete(id);
      if (scope === "external") external.add(id);
      for (const oldest of external) {
        if (external.size <= MAX_EXTERNAL_SESSIONS) break;
        external.delete(oldest);
      }
      persist();
      return scope;
    },
  };
}
