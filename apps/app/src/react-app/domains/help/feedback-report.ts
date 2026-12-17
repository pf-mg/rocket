import { sanitizeDiagnosticString } from "@/app/lib/diagnostic-sanitizer";

export type FeedbackKind = "problem" | "idea" | "question";

export type FeedbackEnvironment = {
  appVersion: string;
  locale: string;
  platform: string;
  os: string;
  online: boolean;
};

export type FeedbackReport = {
  schema: 1;
  kind: FeedbackKind;
  message: string;
  contact: string | null;
  environment: FeedbackEnvironment;
  createdAt: string;
};

export type BuildFeedbackReportInput = {
  kind: FeedbackKind;
  message: string;
  contact?: string;
  environment: FeedbackEnvironment;
  now?: string;
};

export const DEFAULT_FEEDBACK_ENDPOINT = "";
export const MAX_FEEDBACK_MESSAGE_LENGTH = 4000;
export const MAX_FEEDBACK_CONTACT_LENGTH = 200;

export function readFeedbackEndpoint(): string {
  return String(import.meta.env.VITE_ROCKET_FEEDBACK_URL ?? DEFAULT_FEEDBACK_ENDPOINT).trim();
}

export function buildFeedbackReport(input: BuildFeedbackReportInput): FeedbackReport {
  return {
    schema: 1,
    kind: input.kind,
    message: sanitizeDiagnosticString(input.message.trim()).slice(0, MAX_FEEDBACK_MESSAGE_LENGTH),
    contact: input.contact?.trim()
      ? sanitizeDiagnosticString(input.contact.trim()).slice(0, MAX_FEEDBACK_CONTACT_LENGTH)
      : null,
    environment: {
      appVersion: sanitizeDiagnosticString(input.environment.appVersion).slice(0, 80),
      locale: sanitizeDiagnosticString(input.environment.locale).slice(0, 24),
      platform: sanitizeDiagnosticString(input.environment.platform).slice(0, 24),
      os: sanitizeDiagnosticString(input.environment.os).slice(0, 24),
      online: input.environment.online,
    },
    createdAt: input.now ?? new Date().toISOString(),
  };
}

export function feedbackReportToJson(report: FeedbackReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function feedbackReportToMarkdown(report: FeedbackReport): string {
  const env = report.environment;
  return [
    "# Rocket feedback",
    "",
    `- Kind: ${report.kind}`,
    `- Created at: ${report.createdAt}`,
    `- App version: ${env.appVersion || "unknown"}`,
    `- Locale: ${env.locale}`,
    `- Platform: ${env.platform}`,
    `- OS: ${env.os}`,
    `- Online: ${env.online ? "yes" : "no"}`,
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

export type SendFeedbackResult =
  | { ok: true }
  | { ok: false; error: string };

export async function sendFeedbackReport(report: FeedbackReport, endpoint = readFeedbackEndpoint()): Promise<SendFeedbackResult> {
  if (!endpoint) return { ok: false, error: "feedback_endpoint_not_configured" };
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, error: "offline" };
  }
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: feedbackReportToJson(report),
    });
    if (!response.ok) {
      return { ok: false, error: `http_${response.status}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "network_error" };
  }
}
