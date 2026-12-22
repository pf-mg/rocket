import { describe, expect, test } from "bun:test";

import { DenApiError } from "../src/app/lib/den";
import {
  buildPleiadesProviderConfig,
  checkPleiadesServer,
  getPleiadesStatus,
  isPleiadesAppVersion,
  normalizePleiadesModels,
  normalizePleiadesQuota,
  PLEIADES_MODELS_PATH,
  pleiadesRetryAfterSeconds,
  type PleiadesStatus,
  pleiadesInferenceBaseURL,
  pleiadesRequestJson,
  resolvePleiadesBaseUrls,
} from "../src/app/lib/pleiades";

const BASE = { baseUrl: "https://pleiades.instituicao", apiBaseUrl: "https://pleiades.instituicao" };

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  return (input: string, init: RequestInit) => Promise.resolve(handler(input, init));
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("resolvePleiadesBaseUrls", () => {
  test("usa apiBaseUrl explícito quando presente", () => {
    expect(
      resolvePleiadesBaseUrls({ baseUrl: "https://pleiades.instituicao/", apiBaseUrl: "https://api-interna.instituicao/pleiades" }),
    ).toEqual({
      baseUrl: "https://pleiades.instituicao",
      apiBaseUrl: "https://api-interna.instituicao/pleiades",
    });
  });

  test("cai para same-origin sem inventar api.<host>", () => {
    expect(resolvePleiadesBaseUrls({ baseUrl: "https://pleiades.instituicao" })).toEqual({
      baseUrl: "https://pleiades.instituicao",
      apiBaseUrl: "https://pleiades.instituicao",
    });
  });

  test("rejeita base inválida ou http não-local", () => {
    expect(resolvePleiadesBaseUrls({ baseUrl: "  " })).toBe(null);
    expect(resolvePleiadesBaseUrls({ baseUrl: "http://pleiades.instituicao" })).toBe(null);
    expect(resolvePleiadesBaseUrls({ baseUrl: "notaurl" })).toBe(null);
  });

  test("aceita http em loopback para teste local", () => {
    expect(resolvePleiadesBaseUrls({ baseUrl: "http://127.0.0.1:8790" })).toEqual({
      baseUrl: "http://127.0.0.1:8790",
      apiBaseUrl: "http://127.0.0.1:8790",
    });
  });
});

describe("pleiadesInferenceBaseURL", () => {
  test("aponta a engine para o sufixo OpenAI-compatible", () => {
    expect(pleiadesInferenceBaseURL("https://pleiades.instituicao/")).toBe("https://pleiades.instituicao/v1");
  });
});

describe("isPleiadesAppVersion", () => {
  test("aceita payload pleiades válido", () => {
    expect(isPleiadesAppVersion({ server: "pleiades", version: "1.0.0" })).toBe(true);
  });

  test("rejeita payload den ou malformado", () => {
    expect(isPleiadesAppVersion({ version: "1.0.0" })).toBe(false);
    expect(isPleiadesAppVersion({ server: "den", version: "1.0.0" })).toBe(false);
    expect(isPleiadesAppVersion({ server: "pleiades" })).toBe(false);
    expect(isPleiadesAppVersion(null)).toBe(false);
  });
});

describe("normalizePleiadesModels", () => {
  test("aceita o shape real do servidor ({data:[{model, display_name}]})", () => {
    expect(normalizePleiadesModels({ data: [{ model: "qwen3:8b", display_name: "Qwen 3 8B" }] })).toEqual([
      { id: "qwen3:8b", name: "Qwen 3 8B" },
    ]);
  });

  test("aceita shape nativo com nomes", () => {
    expect(normalizePleiadesModels({ models: [{ id: "qwen3:32b", name: "Qwen 3" }] })).toEqual([
      { id: "qwen3:32b", name: "Qwen 3" },
    ]);
  });

  test("aceita fallback OpenAI-compatible e usa id como nome", () => {
    expect(normalizePleiadesModels({ data: [{ id: "m1" }] })).toEqual([{ id: "m1", name: "m1" }]);
  });

  test("ignora entradas inválidas e payload inválido vira lista vazia", () => {
    expect(normalizePleiadesModels({ models: [{ id: "  " }, null, { id: "ok" }] })).toEqual([
      { id: "ok", name: "ok" },
    ]);
    expect(normalizePleiadesModels(null)).toEqual([]);
    expect(normalizePleiadesModels({})).toEqual([]);
  });
});

describe("buildPleiadesProviderConfig", () => {
  test("espelha o provider local OpenAI-compatible da engine", () => {
    const config = buildPleiadesProviderConfig({
      baseURL: "https://pleiades.instituicao/v1",
      models: [{ id: "qwen3:32b", name: "Qwen 3" }],
    });
    expect(config.npm).toBe("@ai-sdk/openai-compatible");
    expect(config.name).toBe("Pleiades (institucional)");
    expect(config.options).toEqual({ baseURL: "https://pleiades.instituicao/v1" });
    expect(config.models?.["qwen3:32b"]?.name).toBe("Qwen 3");
  });

  test("aceita nome personalizado", () => {
    const config = buildPleiadesProviderConfig({ baseURL: "https://x/v1", models: [], name: "PF" });
    expect(config.name).toBe("PF");
  });
});

describe("pleiadesRequestJson", () => {
  test("envia bearer e org header contra o path do contrato", async () => {
    let seenUrl = "";
    let seenHeaders: Record<string, string> = {};
    const fetchImpl = stubFetch((url, init) => {
      seenUrl = url;
      seenHeaders = { ...(init.headers as Record<string, string>) };
      return jsonResponse({ ok: true });
    });
    const payload = await pleiadesRequestJson<{ ok: boolean }>(BASE, PLEIADES_MODELS_PATH, {
      token: "tok",
      organizationId: "org1",
      fetchImpl,
    });
    expect(payload).toEqual({ ok: true });
    expect(seenUrl).toBe("https://pleiades.instituicao/models");
    expect(seenHeaders["Authorization"]).toBe("Bearer tok");
    expect(seenHeaders["x-openwork-org-id"]).toBe("org1");
  });

  test("mapeia erro http para DenApiError com código do payload", async () => {
    const fetchImpl = stubFetch(() => jsonResponse({ error: "session_expired", message: "Sessão expirou." }, 401));
    const error = await pleiadesRequestJson(BASE, PLEIADES_MODELS_PATH, { fetchImpl }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DenApiError);
    expect((error as DenApiError).status).toBe(401);
    expect((error as DenApiError).code).toBe("session_expired");
  });

  test("falha de rede vira status 0 sem vazar segredo", async () => {
    const fetchImpl = stubFetch(() => {
      throw new Error("boom");
    });
    const error = await pleiadesRequestJson(BASE, PLEIADES_MODELS_PATH, { token: "tok", fetchImpl }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(DenApiError);
    expect((error as DenApiError).status).toBe(0);
    expect((error as DenApiError).message).not.toContain("tok");
  });
});

describe("getPleiadesStatus", () => {
  test("classifica sessão encerrada, origem estranha e rede", () => {
    expect(getPleiadesStatus(new DenApiError(401, "session_expired", "x"))).toBe("unauthorized");
    expect(getPleiadesStatus(new DenApiError(401, "proxy_bloqueou", "x"))).toBe("unreachable");
    expect(getPleiadesStatus(new DenApiError(404, "x", "x"))).toBe("not-pleiades");
    expect(getPleiadesStatus(new DenApiError(0, "network_unreachable", "x"))).toBe("unreachable");
    expect(getPleiadesStatus(new Error("x"))).toBe("unreachable");
  });
});

describe("checkPleiadesServer", () => {
  test("retorna versão quando a origem é Pleiades", async () => {
    const fetchImpl = stubFetch(() => jsonResponse({ server: "pleiades", version: "1.0.0" }));
    await expect(checkPleiadesServer(BASE, { fetchImpl })).resolves.toEqual({
      server: "pleiades",
      version: "1.0.0",
    });
  });

  test("retorna null para origem Den (fallback local preservado)", async () => {
    const fetchImpl = stubFetch(() => jsonResponse({ version: "0.0.0" }));
    await expect(checkPleiadesServer(BASE, { fetchImpl })).resolves.toBe(null);
  });
});

describe("getPleiadesStatus (tabela (status, code), Req 12.1)", () => {
  const table: Array<[number, string, PleiadesStatus]> = [
    [401, "invalid_token", "unauthorized"],
    [403, "account_pending", "pending"],
    [403, "forbidden_origin", "forbidden"],
    [403, "forbidden", "forbidden"],
    [403, "qualquer_outro", "forbidden"],
    [429, "quota_exceeded", "quota"],
    [429, "quota_wait_timeout", "quota"],
    [429, "too_many_requests", "busy"],
    [503, "identity_unavailable", "identity-unavailable"],
    [404, "not_found", "not-pleiades"],
    [0, "network_unreachable", "unreachable"],
    [500, "internal_error", "unreachable"],
    [503, "service_unavailable", "unreachable"],
    [429, "rate_limited", "unreachable"],
  ];
  test.each(table)("%d %s -> %s", (status, code, expected) => {
    expect(getPleiadesStatus(new DenApiError(status, code, "x"))).toBe(expected);
  });

  // **Validates: Requirements 12.1**
  // Propriedade 20: a função é total, estável e só devolve estados definidos.
  test("Property 20: total, estável e restrita aos estados definidos", () => {
    const defined = new Set<PleiadesStatus>([
      "connected", "unreachable", "not-pleiades", "unauthorized",
      "pending", "forbidden", "quota", "busy", "identity-unavailable",
    ]);
    const statuses = [0, 200, 400, 401, 403, 404, 409, 429, 500, 502, 503, 504];
    const codes = [
      "invalid_token", "account_pending", "forbidden_origin", "forbidden", "quota_exceeded",
      "quota_wait_timeout", "too_many_requests", "identity_unavailable", "not_found",
      "network_unreachable", "internal_error", "", "zzz", "request_failed",
    ];
    let seed = 20;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let i = 0; i < 300; i += 1) {
      const status = statuses[next(statuses.length)]!;
      const code = codes[next(codes.length)]!;
      const first = getPleiadesStatus(new DenApiError(status, code, "m"));
      expect(defined.has(first)).toBe(true);
      expect(getPleiadesStatus(new DenApiError(status, code, "m"))).toBe(first);
      if (status === 0) expect(first).toBe("unreachable");
    }
    for (const value of [null, undefined, "x", 42, {}, new Error("x")]) {
      expect(getPleiadesStatus(value)).toBe("unreachable");
    }
  });
});

describe("Retry-After em resposta 429", () => {
  test("chega ao erro e é lido por pleiadesRetryAfterSeconds", async () => {
    const fetchImpl = stubFetch(
      () =>
        new Response(JSON.stringify({ error: "quota_exceeded", message: "m" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "120" },
        }),
    );
    const error = await pleiadesRequestJson(BASE, PLEIADES_MODELS_PATH, { fetchImpl }).catch((e: unknown) => e);
    expect(getPleiadesStatus(error)).toBe("quota");
    expect(pleiadesRetryAfterSeconds(error)).toBe(120);
    expect(pleiadesRetryAfterSeconds(new DenApiError(429, "quota_exceeded", "m"))).toBe(null);
  });
});

describe("normalizePleiadesModels: auto primeiro e multiplicador", () => {
  test("move auto para o início e lê pleiades.multiplier", () => {
    const models = normalizePleiadesModels({
      data: [
        { id: "qwen3:32b", pleiades: { multiplier: 3 } },
        { id: "auto", pleiades: { multiplier: 1 } },
        { id: "minha-gpu/x", pleiades: { multiplier: 0 } },
      ],
    });
    expect(models.map((model) => model.id)).toEqual(["auto", "qwen3:32b", "minha-gpu/x"]);
    expect(models.map((model) => model.multiplier)).toEqual([1, 3, 0]);
  });
});

describe("normalizePleiadesQuota", () => {
  test("lê janelas com e sem limite e ignora payload inválido", () => {
    const windows = normalizePleiadesQuota({
      windows: {
        "5h": { used: 10, limit: 100, exceeded: false },
        week: { used: 500, limit: null, exceeded: false },
        month: { used: 9, limit: 5, exceeded: true, retry_after_seconds: 60 },
      },
    });
    expect(windows).toEqual([
      { id: "5h", used: 10, limit: 100, exceeded: false, retryAfterSeconds: null },
      { id: "week", used: 500, limit: null, exceeded: false, retryAfterSeconds: null },
      { id: "month", used: 9, limit: 5, exceeded: true, retryAfterSeconds: 60 },
    ]);
    expect(normalizePleiadesQuota(null)).toEqual([]);
    expect(normalizePleiadesQuota({ windows: { x: { limit: 1 } } })).toEqual([]);
  });
});
