import { create } from "zustand"

import { t } from "@/i18n"
import type { ChatToolReconnectAction } from "./error-attribution"

export type ChatMcpReconnectPhase =
  | "ready"
  | "opening"
  | "authorization_opened"
  | "connected"
  | "failed"

export type ChatMcpReconnectRecord = {
  phase: ChatMcpReconnectPhase
  error: string | null
  authorizeUrl: string | null
}

type ChatMcpReconnectStore = {
  records: Record<string, ChatMcpReconnectRecord>
  setRecord: (key: string, record: ChatMcpReconnectRecord) => void
  reset: () => void
}

const READY_RECORD: ChatMcpReconnectRecord = { phase: "ready", error: null, authorizeUrl: null }

export function chatMcpReconnectKey(toolCallId: string, connectionId: string): string {
  return `${toolCallId}:${connectionId}`
}

export const useChatMcpReconnectStore = create<ChatMcpReconnectStore>((set) => ({
  records: {},
  setRecord: (key, record) => set((state) => ({
    records: { ...state.records, [key]: record },
  })),
  reset: () => set({ records: {} }),
}))

export function chatMcpReconnectRecord(key: string): ChatMcpReconnectRecord {
  return useChatMcpReconnectStore.getState().records[key] ?? READY_RECORD
}

export type ChatMcpReconnectPresentation = {
  badgeLabel: string
  buttonLabel: string
  disabled: boolean
}

export function chatMcpReconnectPresentation(
  action: ChatToolReconnectAction,
  phase: ChatMcpReconnectPhase,
): ChatMcpReconnectPresentation {
  const required = t("capability.reconnect.required")
  switch (phase) {
    case "opening":
      return { badgeLabel: required, buttonLabel: t("capability.reconnect.opening"), disabled: true }
    case "authorization_opened":
      return { badgeLabel: required, buttonLabel: t("capability.reconnect.open_again"), disabled: false }
    case "connected":
      return { badgeLabel: t("capability.reconnect.connected"), buttonLabel: t("capability.reconnect.try_again"), disabled: false }
    case "failed":
      return { badgeLabel: t("capability.reconnect.failed"), buttonLabel: t("capability.reconnect.try_reconnecting"), disabled: false }
    default:
      return { badgeLabel: required, buttonLabel: action.label, disabled: false }
  }
}
