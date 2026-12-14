import { openworkCloudMcpConnectionActionSchema } from "@openwork/types/den/mcp-connection-action"

import { t } from "@/i18n"

export type ToolErrorAttribution = {
  label: string
  confidence: "Confirmed" | "Inferred"
  description: string
}

export type ChatToolReconnectAction = {
  connectionId: string
  connectionName: string
  label: string
}

export type ChatToolReconnectProgress =
  | { phase: "opening" }
  | { phase: "authorization_opened"; authorizeUrl: string }
export type ChatToolReconnectResult = "connected"

const OPENWORK_CLOUD_CAPABILITY_TOOLS = new Set([
  "openwork-cloud_search_capabilities",
  "openwork-cloud_execute_capability",
])

const MAX_PARSED_RESULT_LENGTH = 64 * 1_024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseResultRecord(result: unknown): Record<string, unknown> | null {
  if (isRecord(result)) return result
  if (typeof result !== "string") return null
  if (result.length > MAX_PARSED_RESULT_LENGTH) return null

  const trimmed = result.trim()
  const jsonStart = trimmed.indexOf("{")
  const jsonEnd = trimmed.lastIndexOf("}")
  const candidates = [
    trimmed,
    ...(jsonStart > 0 ? [trimmed.slice(jsonStart)] : []),
    ...(jsonStart >= 0 && jsonEnd > jsonStart ? [trimmed.slice(jsonStart, jsonEnd + 1)] : []),
  ]

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      if (isRecord(parsed)) return parsed
    } catch {
      // The engine may wrap the MCP JSON in a plain error message.
    }
  }
  return null
}

function diagnosticFromError(errorText: string): Record<string, unknown> | null {
  const parsed = parseResultRecord(errorText)
  if (!parsed) return null
  return isRecord(parsed.diagnostic) ? parsed.diagnostic : parsed
}

function stringValue(record: Record<string, unknown> | null, key: string): string | undefined {
  const value = record?.[key]
  return typeof value === "string" && value.trim() ? value : undefined
}

function numberValue(record: Record<string, unknown> | null, key: string): number | undefined {
  const value = record?.[key]
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function confirmed(label: string, description: string): ToolErrorAttribution {
  return { label, confidence: "Confirmed", description }
}

export function reconnectActionFromChatToolResult(
  toolName: string,
  result: unknown,
): ChatToolReconnectAction | null {
  // Tool output is otherwise untrusted. Only the two canonical OpenWork Cloud
  // capability tools may turn a structured Den response into a UI action.
  // Discovery is included because it performs a live connection probe before
  // the agent can safely proceed to execution.
  if (!OPENWORK_CLOUD_CAPABILITY_TOOLS.has(toolName)) return null

  const parsed = parseResultRecord(result)
  if (!parsed) return null

  const candidates = [
    ...(isRecord(parsed.connectionStatus) ? [parsed.connectionStatus] : []),
    ...(Array.isArray(parsed.matches)
      ? parsed.matches
        .filter(isRecord)
        .map((match) => match.connectionStatus)
        .filter(isRecord)
      : []),
  ]
  const reconnectTargets = new Map<string, ChatToolReconnectAction>()
  for (const connectionStatus of candidates) {
    const parsedStatus = openworkCloudMcpConnectionActionSchema.safeParse(connectionStatus)
    if (!parsedStatus.success) continue
    const status = parsedStatus.data
    if (status.authType !== "oauth" || status.credentialMode !== "per_member" || status.actor !== "member"
      || status.action.surface !== "openwork_your_connections"
      || !((status.state === "needs_connection" && status.action.type === "connect")
        || (status.state === "reauth_required" && status.action.type === "reconnect"))) continue
    const { connectionId, connectionName } = status
    reconnectTargets.set(connectionId, {
      connectionId,
      connectionName,
      label: status.state === "needs_connection"
        ? t("capability.reconnect.connect")
        : t("capability.reconnect.reconnect"),
    })
  }

  // One tool row should never guess which of several connections the user
  // intended to authorize. Multi-connection search results remain descriptive.
  if (reconnectTargets.size !== 1) return null
  const [action] = reconnectTargets.values()

  // Keep the chat action concise and derived from the trusted connection
  // identity. Diagnostic operator guidance can be much longer than a button
  // label, and tool output must never get to inject arbitrary action copy.
  return action
}

export function attributeChatToolError(errorText: string): ToolErrorAttribution | null {
  if (errorText.length > MAX_PARSED_RESULT_LENGTH) return null
  const diagnostic = diagnosticFromError(errorText)
  const code = stringValue(diagnostic, "code")
  const category = stringValue(diagnostic, "category")
  const phase = stringValue(diagnostic, "phase")
  const httpStatus = numberValue(diagnostic, "httpStatus")
  const providerStatus = numberValue(diagnostic, "providerStatus")
  const providerCode = stringValue(diagnostic, "providerCode")

  if (
    errorText.includes("OpenWork stopped waiting after")
    || /The capability call exceeded \d+(?:\.\d+)?s\b/.test(errorText)
    || code === "MCP_LIFECYCLE_DEADLINE"
    || code === "MCP_REQUEST_TIMEOUT"
    || category === "lifecycle_deadline"
  ) {
    return confirmed(
      t("capability.attribution.timeout_label"),
      t("capability.attribution.timeout_description"),
    )
  }

  if (
    category === "security_blocked"
    || code === "MCP_URL_BLOCKED"
    || code === "MCP_FETCH_FORBIDDEN_PORT"
  ) {
    return confirmed(
      t("capability.attribution.blocked_label"),
      t("capability.attribution.blocked_description"),
    )
  }

  if (httpStatus !== undefined && (httpStatus < 200 || httpStatus >= 300)) {
    return confirmed(
      t("capability.attribution.http_label", { status: httpStatus }),
      t("capability.attribution.http_description", { status: httpStatus }),
    )
  }

  if (
    phase?.startsWith("PROVIDER_")
    || category?.startsWith("provider_")
    || providerStatus !== undefined
    || providerCode !== undefined
  ) {
    return confirmed(
      t("capability.attribution.provider_label"),
      providerStatus === undefined
        ? t("capability.attribution.provider_description")
        : t("capability.attribution.provider_description_status", { status: providerStatus }),
    )
  }

  if (/\b(?:timed out|timeout|deadline exceeded)\b/i.test(errorText)) {
    return {
      label: t("capability.attribution.timeout_unclear_label"),
      confidence: "Inferred",
      description: t("capability.attribution.timeout_unclear_description"),
    }
  }

  return null
}
