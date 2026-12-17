import { describe, expect, test } from "bun:test";

import {
  buildFeedbackReport,
  feedbackReportToJson,
  feedbackReportToMarkdown,
  sendFeedbackReport,
} from "../src/react-app/domains/help/feedback-report";

const environment = {
  appVersion: "1.2.3",
  locale: "pt-BR",
  platform: "desktop",
  os: "macos",
  online: true,
};

describe("feedback report", () => {
  test("sanitizes tokens and trims optional contact", () => {
    const report = buildFeedbackReport({
      kind: "problem",
      message: "Falhou com Bearer abc.def.ghi e JWT eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk",
      contact: "  user@example.com  ",
      environment,
      now: "2026-12-17T12:00:00.000Z",
    });
    expect(report.message).toContain("Bearer [REDACTED]");
    expect(report.message).not.toContain("abc.def.ghi");
    expect(report.message).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(report.contact).toBe("user@example.com");
    expect(report.createdAt).toBe("2026-12-17T12:00:00.000Z");
  });

  test("serializes JSON and Markdown previews", () => {
    const report = buildFeedbackReport({
      kind: "idea",
      message: "Adicionar atalho",
      environment,
      now: "2026-12-17T12:00:00.000Z",
    });
    const json = JSON.parse(feedbackReportToJson(report));
    expect(json.schema).toBe(1);
    expect(json.kind).toBe("idea");
    expect(json.environment.appVersion).toBe("1.2.3");
    const markdown = feedbackReportToMarkdown(report);
    expect(markdown).toContain("Adicionar atalho");
    expect(markdown).toContain("App version: 1.2.3");
  });

  test("does not send when endpoint is not configured", async () => {
    const report = buildFeedbackReport({ kind: "question", message: "Como configuro?", environment });
    const result = await sendFeedbackReport(report, "");
    expect(result).toEqual({ ok: false, error: "feedback_endpoint_not_configured" });
  });
});
