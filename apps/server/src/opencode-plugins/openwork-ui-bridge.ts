import { readFile } from "node:fs/promises";

// The desktop creates a per-launch bearer token and passes its discovery path
// to the local engine. Never send that token to a non-loopback destination.
export async function uiBridgeRequest(path: string, options: { method?: string; body?: unknown; timeoutMs?: number | null; signal?: AbortSignal } = {}): Promise<unknown> {
  const discovery = process.env.OPENWORK_UI_CONTROL_DISCOVERY?.trim();
  if (!discovery) return { ok: false, code: "browser_unavailable", error: "O navegador local não está disponível nesta sessão." };
  try {
    const parsed = JSON.parse(await readFile(discovery, "utf8")) as { baseUrl?: string; token?: string };
    if (typeof parsed.baseUrl !== "string" || typeof parsed.token !== "string") throw new Error("Invalid discovery file");
    const base = new URL(parsed.baseUrl);
    if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || base.username || base.password || !base.port) throw new Error("Invalid bridge address");
    const signal = options.timeoutMs === null && options.signal ? options.signal
      : options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 30_000)]) : AbortSignal.timeout(options.timeoutMs ?? 30_000);
    const response = await fetch(new URL(path, base), { method: options.method ?? "GET", redirect: "error", signal,
      headers: { Authorization: `Bearer ${parsed.token}`, "Content-Type": "application/json" },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}) });
    return await response.json();
  } catch {
    return { ok: false, code: "browser_disconnected", dispatched: false, mayHaveChangedState: true, retrySafe: false,
      error: "A conexão com o navegador foi interrompida. Uma ação pode ter sido executada; observe a aba antes de tentar novamente." };
  }
}
