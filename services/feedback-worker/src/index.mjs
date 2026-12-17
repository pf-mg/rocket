const MAX_BODY_BYTES = 16 * 1024;
const KINDS = new Set(["problem", "idea", "question"]);
const DEFAULT_REPO = "pf-mg/rocket-feedback";

function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json;charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      ...extraHeaders,
    },
  });
}

function redact(value) {
  return String(value ?? "")
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]")
    .replace(/\bow[thc]_[A-Za-z0-9_-]+\b/g, "[REDACTED]");
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? redact(value.trim()).slice(0, maxLength) : "";
}

function validatePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "invalid_payload";
  if (payload.schema !== 1) return "unsupported_schema";
  if (!KINDS.has(payload.kind)) return "invalid_kind";
  const message = cleanText(payload.message, 4000);
  if (!message) return "missing_message";
  const contact = cleanText(payload.contact, 200);
  const env = payload.environment && typeof payload.environment === "object" ? payload.environment : {};
  return {
    kind: payload.kind,
    message,
    contact: contact || null,
    environment: {
      appVersion: cleanText(env.appVersion, 80),
      locale: cleanText(env.locale, 24),
      platform: cleanText(env.platform, 24),
      os: cleanText(env.os, 24),
      online: env.online === true,
    },
    createdAt: cleanText(payload.createdAt, 40) || new Date().toISOString(),
  };
}

function buildIssueBody(report) {
  const env = report.environment;
  return [
    "Feedback received through the Rocket app.",
    "",
    `- **Kind:** ${report.kind}`,
    `- **Created at:** ${report.createdAt}`,
    `- **App version:** ${env.appVersion || "not provided"}`,
    `- **Locale:** ${env.locale || "not provided"}`,
    `- **Platform:** ${env.platform || "not provided"}`,
    `- **OS:** ${env.os || "not provided"}`,
    `- **Online:** ${env.online ? "yes" : "no"}`,
    "",
    "## Message",
    "",
    report.message,
    "",
    "## Contact",
    "",
    report.contact ?? "(not provided)",
    "",
  ].join("\n");
}

function issueTitle(report) {
  const firstLine = report.message.split(/\r?\n/).find((line) => line.trim()) ?? report.message;
  const clipped = firstLine.trim().slice(0, 72);
  return `[${report.kind}] ${clipped}${firstLine.trim().length > 72 ? "…" : ""}`;
}

async function createIssue({ token, repo, report, fetchImpl }) {
  const response = await fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "rocket-feedback-worker",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      title: issueTitle(report),
      body: buildIssueBody(report),
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`github_${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const data = await response.json();
  return { number: data.number, htmlUrl: data.html_url };
}

async function checkRateLimit(env, request) {
  const kv = env.RATE_LIMIT;
  if (!kv) return true;
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const key = `feedback-rate:${ip}`;
  try {
    const existing = await kv.get(key);
    if (existing) return false;
    await kv.put(key, "1", { expirationTtl: 60 });
    return true;
  } catch {
    return true;
  }
}

export async function handleFeedbackRequest(request, env = {}, fetchImpl = fetch) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type",
      },
    });
  }
  if (request.method !== "POST") return jsonResponse(405, { ok: false, error: "method_not_allowed" });

  const lengthHeader = Number.parseInt(request.headers.get("content-length") || "0", 10);
  if (Number.isFinite(lengthHeader) && lengthHeader > MAX_BODY_BYTES) {
    return jsonResponse(413, { ok: false, error: "payload_too_large" });
  }

  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return jsonResponse(400, { ok: false, error: "invalid_body" });
  }
  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
    return jsonResponse(413, { ok: false, error: "payload_too_large" });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse(400, { ok: false, error: "invalid_json" });
  }

  const validated = validatePayload(payload);
  if (typeof validated === "string") return jsonResponse(400, { ok: false, error: validated });

  if (!(await checkRateLimit(env, request))) {
    return jsonResponse(429, { ok: false, error: "rate_limited" });
  }

  const token = env.GITHUB_TOKEN;
  if (!token) return jsonResponse(500, { ok: false, error: "feedback_not_configured" });
  const repo = env.GITHUB_REPO || DEFAULT_REPO;

  try {
    const issue = await createIssue({ token, repo, report: validated, fetchImpl });
    return jsonResponse(201, { ok: true, issue });
  } catch {
    return jsonResponse(502, { ok: false, error: "delivery_failed" });
  }
}

export default {
  async fetch(request, env) {
    return handleFeedbackRequest(request, env);
  },
};
