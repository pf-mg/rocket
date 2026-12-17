import { describe, expect, test } from "bun:test";

import { handleFeedbackRequest } from "./index.mjs";

function validPayload(overrides = {}) {
  return {
    schema: 1,
    kind: "idea",
    message: "Adicionar atalho para a ajuda",
    environment: {
      appVersion: "1.2.3",
      locale: "pt-BR",
      platform: "desktop",
      os: "macos",
      online: true,
    },
    createdAt: "2026-12-17T12:00:00.000Z",
    ...overrides,
  };
}

function postRequest(payload) {
  return new Request("https://feedback.example.test/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("feedback worker", () => {
  test("creates an issue in the configured private repository", async () => {
    let requestedUrl = "";
    let requestedInit = null;
    const fetchImpl = async (url, init) => {
      requestedUrl = url;
      requestedInit = init;
      return new Response(JSON.stringify({ number: 42, html_url: "https://github.com/pf-mg/rocket-feedback/issues/42" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };
    const response = await handleFeedbackRequest(
      postRequest(validPayload()),
      { GITHUB_TOKEN: "secret-token", GITHUB_REPO: "pf-mg/rocket-feedback" },
      fetchImpl,
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.issue.number).toBe(42);
    expect(requestedUrl).toBe("https://api.github.com/repos/pf-mg/rocket-feedback/issues");
    const issueBody = JSON.parse(requestedInit.body);
    expect(issueBody.title).toBe("[idea] Adicionar atalho para a ajuda");
    expect(issueBody.body).toContain("Adicionar atalho para a ajuda");
    expect(requestedInit.headers.Authorization).toBe("Bearer secret-token");
  });

  test("rejects invalid methods, payloads and oversized bodies", async () => {
    expect((await handleFeedbackRequest(new Request("https://feedback.example.test/", { method: "GET" }))).status).toBe(405);
    expect((await handleFeedbackRequest(new Request("https://feedback.example.test/", { method: "POST", body: "not-json" }))).status).toBe(400);
    expect((await handleFeedbackRequest(postRequest(validPayload({ message: "" })))).status).toBe(400);
    expect((await handleFeedbackRequest(postRequest(validPayload({ kind: "other" })))).status).toBe(400);
    const huge = "x".repeat(17 * 1024);
    expect((await handleFeedbackRequest(postRequest(validPayload({ message: huge })))).status).toBe(413);
  });

  test("requires a GitHub token and redacts secrets from messages", async () => {
    const response = await handleFeedbackRequest(postRequest(validPayload()), {});
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, error: "feedback_not_configured" });

    let issueBody = null;
    const fetchImpl = async (_url, init) => {
      issueBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ number: 1, html_url: "https://github.com/pf-mg/rocket-feedback/issues/1" }), { status: 201 });
    };
    await handleFeedbackRequest(
      postRequest(validPayload({ message: "Authorization: Bearer super-secret-token" })),
      { GITHUB_TOKEN: "token" },
      fetchImpl,
    );
    expect(issueBody.body).not.toContain("super-secret-token");
    expect(issueBody.body).toContain("Bearer [REDACTED]");
  });

  test("answers CORS preflight", async () => {
    const response = await handleFeedbackRequest(new Request("https://feedback.example.test/", { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });
});
