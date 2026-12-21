import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGlobalRuntimeOpencodeConfig } from "./runtime-opencode-config-store.js";
import { startSandboxProfileProviders } from "./sandbox-profile-providers.js";
import { serve } from "./serve-node.js";
import type { ServerConfig } from "./types.js";

test("the profile relay keeps saved credentials on the host and refuses redirects and unknown models", async () => {
  const root = await mkdtemp(join(tmpdir(), "rocket-profile-providers-"));
  const keys = ["OPENWORK_RUNTIME_DB", "OPENWORK_ENV_STORE", "ROCKET_APP_ROOT", "OPENCODE_CONFIG_DIR", "XDG_DATA_HOME"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const config = { configPath: join(root, "server.json"), workspaces: [{ id: "ws_local" }] } as ServerConfig;
  let relay: Awaited<ReturnType<typeof startSandboxProfileProviders>> = null;
  const received: (string | null)[] = [];
  const model = await serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    received.push(request.headers.get("authorization"));
    const url = new URL(request.url);
    if (url.pathname === "/v1/chat/completions") return Response.json({ result: "ok" });
    return Response.redirect(`http://127.0.0.1:${url.port}/v1/chat/completions`);
  }});
  try {
    process.env.OPENWORK_RUNTIME_DB = join(root, "runtime.sqlite");
    process.env.OPENWORK_ENV_STORE = join(root, "env.json");
    process.env.ROCKET_APP_ROOT = join(root, "rocket");
    // Credenciais externas do OpenCode não podem ser lidas: o relay usa só engine.data do Rocket.
    process.env.OPENCODE_CONFIG_DIR = join(root, "external-config");
    process.env.XDG_DATA_HOME = join(root, "external-data");
    await mkdir(join(root, "external-data", "opencode"), { recursive: true });
    await writeFile(join(root, "external-data", "opencode", "auth.json"), JSON.stringify({ local: { type: "api", key: "external-key" } }));
    await mkdir(join(root, "rocket", "engine", "data", "opencode"), { recursive: true });
    await writeFile(join(root, "rocket", "engine", "data", "opencode", "auth.json"), JSON.stringify({ local: { type: "api", key: "host-only-key" } }));
    await writeFile(join(root, "env.json"), JSON.stringify({ variables: [{ key: "REDIRECT_API_KEY", value: "local-env-key" }] }));
    const local = { npm: "@ai-sdk/openai-compatible", options: { baseURL: `http://localhost:${model.port}/v1` }, models: { "model-1": { name: "Local" } } };
    await writeGlobalRuntimeOpencodeConfig(config, () => ({ provider: {
      local, redirect: { ...local, env: ["REDIRECT_API_KEY"], options: { baseURL: `http://127.0.0.1:${model.port}/redirect` } },
      external: { ...local, options: { baseURL: "https://example.invalid/v1" } },
      arbitrary: { ...local, npm: "unapproved-package" },
      disabled: local,
    }, disabled_providers: ["disabled"] }));
    relay = await startSandboxProfileProviders(config);
    expect(relay?.catalog.map(item => item.providerID)).toEqual(["local", "redirect"]);
    expect(JSON.stringify(relay?.providers)).not.toContain("host-only-key");
    expect(JSON.stringify(relay?.providers)).not.toContain("local-env-key");
    expect(JSON.stringify(relay?.providers)).not.toContain("external-key");
    const request = (id: string, modelId: string, authenticated = true) => {
      const settings = relay!.providers[id]!.settings;
      return fetch(settings.baseURL + "/chat/completions", {
        method: "POST",
        headers: authenticated ? { authorization: `Bearer ${settings.apiKey}` } : {},
        body: JSON.stringify({ model: modelId }),
      });
    };
    expect((await request("local", "unknown")).status).toBe(403);
    expect((await request("local", "model-1", false)).status).toBe(403);
    expect(await (await request("local", "model-1")).json()).toEqual({ result: "ok" });
    expect((await request("redirect", "model-1")).status).toBe(502);
    expect(received).toEqual(["Bearer host-only-key", "Bearer local-env-key"]);
  } finally {
    await relay?.stop();
    await model.stop();
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await rm(root, { recursive: true, force: true });
  }
});
