import { sandboxPromptHasHostFiles } from "./sandbox-host-guards.js";

/** Narrow experimental engine API. Unknown methods/routes fail closed. This is
 * not a guard for Rocket's separate server, Electron or other engine ports. */
export function assertSandboxEngineRequest(path: string, method: string, body: unknown): void {
  const verb = method.toUpperCase();
  // Only canonical local API paths, with no query or encoded delimiters; the
  // caller supplies workspace location separately under server control.
  if (!/^\/api\/[A-Za-z0-9_./-]+$/.test(path) || path.includes("//") || path.split("/").some(part => part === "." || part === "..")) throw new Error("Sandbox engine route blocked");
  const id = "[A-Za-z0-9_-]+";
  const reads = new RegExp(`^/api/(?:model|provider|agent|session(?:/${id}(?:/(?:message(?:/${id})?|status|todo|children|diff))?)?)$`);
  const writes = new RegExp(`^/api/session(?:/${id}(?:/(?:prompt|abort|interrupt|compact))?)?$`);
  if ((verb === "GET" && !reads.test(path)) || (verb === "POST" && !writes.test(path)) || (verb !== "GET" && verb !== "POST")) throw new Error("Sandbox engine route blocked");
  if (verb === "POST" && sandboxPromptHasHostFiles(body)) throw new Error("Host file attachments are unavailable in the sandbox");
}
