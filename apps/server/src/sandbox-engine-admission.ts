import { ApiError } from "./errors.js";

const REQUIRED_VERSION = "2.2.6";
type Engine = {
  projectConfigDisabled: boolean;
  fetchJson(path: string, init: { directory: string; timeoutMs: number }): Promise<{ status: number; json: unknown }>;
};
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Admission is only one layer: callers must also enforce host routes, attachments,
 * lifecycle transitions and a verified sandbox runtime. Never take these inputs
 * from a request or a workspace file. Nothing calls this from production yet.
 */
export async function assertMandatorySandboxEngine(
  engine: Engine | null,
  options: { directory: string; version: string | undefined; expectedPluginPath: string; sandboxBridgeAvailable: boolean },
): Promise<void> {
  const unavailable = () => new ApiError(503, "sandbox_unavailable", "Não foi possível verificar o isolamento. Nenhuma operação foi executada.");
  if (!engine || !options.sandboxBridgeAvailable || !engine.projectConfigDisabled || !options.expectedPluginPath || options.version?.replace(/^v/, "") !== REQUIRED_VERSION) throw unavailable();
  let response: { status: number; json: unknown };
  try { response = await engine.fetchJson("/api/plugin", { directory: options.directory, timeoutMs: 10_000 }); }
  catch { throw unavailable(); }
  const plugins = record(response.json) && Array.isArray(response.json.data) ? response.json.data : [];
  const matches = plugins.filter((plugin) => record(plugin) && plugin.id === "openwork.sandbox");
  const plugin = matches[0];
  if (response.status !== 200 || matches.length !== 1 || !record(plugin) || !record(plugin.state) || plugin.state.status !== "active" || !record(plugin.source) || plugin.source.type !== "local" || plugin.source.path !== options.expectedPluginPath) throw unavailable();
}
