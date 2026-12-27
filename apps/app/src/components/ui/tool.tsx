"use client"

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import {
  attributeChatToolError,
  type ChatToolReconnectAction,
  type ChatToolReconnectProgress,
  type ChatToolReconnectResult,
  type ToolErrorAttribution,
} from "@/components/tools/error-attribution"
import { useChatToolReconnect } from "@/components/tools/use-chat-tool-reconnect"
import { PermissionNotice } from "@/components/chat/permission-notice"
import { t } from "@/i18n"
import { getToolActivityLabel, isToolPartInFlight } from "@/lib/tool-activity"
import { cn } from "@/lib/utils"
import {
  Bot,
  BookOpenCheck,
  Check,
  CircleAlert,
  Copy,
  ExternalLink,
  FilePen,
  KeyRound,
  ListTodo,
  LoaderCircle,
  MessageCircleQuestion,
  RefreshCcw,
  Search,
  SquareCode,
  Wrench,
} from "lucide-react"
import { useCallback, useState } from "react"
import type { DynamicToolUIPart, ToolUIPart } from "ai"

function toolIcon(part: ToolPart) {
  const name = part.type === "dynamic-tool" ? part.toolName : part.type
  switch (name) {
    case "edit":
    case "write":
    case "apply_patch":
      return FilePen
    case "grep":
    case "glob":
      return Search
    case "lsp":
      return SquareCode
    case "skill":
      return BookOpenCheck
    case "todowrite":
      return ListTodo
    case "question":
      return MessageCircleQuestion
    case "request_env_var":
    case "env_var_request":
      return KeyRound
    case "task":
      return Bot
    default:
      return Wrench
  }
}

export type ToolPart = ToolUIPart | DynamicToolUIPart

export type ToolProps = {
  title?: string
  toolPart: ToolPart
  defaultOpen?: boolean
  className?: string
  onReconnect?: (
    action: ChatToolReconnectAction,
    onProgress: (progress: ChatToolReconnectProgress) => void,
  ) => Promise<ChatToolReconnectResult>
  onReopenAuthorization?: (action: ChatToolReconnectAction, authorizeUrl: string) => Promise<void>
  onRetry?: (action: ChatToolReconnectAction) => void | Promise<void>
}

const formatValue = (value: unknown): string => {
  if (value === null) return "null"
  if (value === undefined) return "undefined"
  if (typeof value === "string") return value
  if (typeof value === "object") {
    return JSON.stringify(value, null, 2)
  }
  return String(value)
}

function isDiffText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.includes("@@") || value.includes("+++ ") || value.includes("--- "))
  )
}

/** Tools like apply_patch carry the diff in their input (patchText). */
function getInputDiff(input: unknown): string | null {
  if (isDiffText(input)) {
    return input
  }
  if (typeof input === "object" && input !== null && "patchText" in input) {
    const value = input.patchText
    if (isDiffText(value)) {
      return value
    }
  }
  return null
}

function diffLineClass(line: string) {
  if (line.startsWith("+")) return "text-green-11 bg-green-1/40"
  if (line.startsWith("-")) return "text-red-11 bg-red-1/40"
  if (line.startsWith("@@")) return "text-blue-11 bg-blue-1/30"
  return ""
}

function DiffLines({ diff }: { diff: string }) {
  return (
    <div className="max-h-60 overflow-auto rounded-md font-mono leading-relaxed">
      {diff.split("\n").map((line, index) => (
        <div
          key={`${index}:${line}`}
          className={cn(
            "whitespace-pre-wrap wrap-break-word px-1",
            diffLineClass(line)
          )}
        >
          {line || " "}
        </div>
      ))}
    </div>
  )
}

function reconnectAttribution(action: ChatToolReconnectAction, label: string, connected: boolean): ToolErrorAttribution {
  return {
    label,
    confidence: "Confirmed",
    description: connected
      ? t("capability.reconnect.fresh_authorization", { name: action.connectionName })
      : t("capability.reconnect.rejected_authorization", { name: action.connectionName }),
  }
}

/** The engine reports a question the person dismissed as a tool error. */
function isDismissedQuestion(toolPart: ToolProps["toolPart"]): boolean {
  const name = toolPart.type === "dynamic-tool" ? toolPart.toolName : toolPart.type.replace(/^tool-/, "")
  return name === "question"
    && toolPart.state === "output-error"
    && Boolean(toolPart.errorText?.includes("dismissed this question"))
}

const Tool = ({
  title,
  toolPart,
  defaultOpen = false,
  className,
  onReconnect,
  onReopenAuthorization,
  onRetry,
}: ToolProps) => {
  const { state, input } = toolPart
  const inFlight = isToolPartInFlight(toolPart)
  const dismissed = isDismissedQuestion(toolPart)
  const isError = state === "output-error" && !dismissed
  const { reconnectAction, reconnectState, reconnectError, reconnectPresentation, handleReconnect } =
    useChatToolReconnect(toolPart, { onReconnect, onReopenAuthorization, onRetry })
  const errorAttribution = reconnectAction
    ? reconnectAttribution(reconnectAction, reconnectPresentation?.badgeLabel ?? t("capability.reconnect.required"), reconnectState === "connected")
    : isError && toolPart.errorText
      ? attributeChatToolError(toolPart.errorText)
      : null
  const label = title ?? getToolActivityLabel(toolPart)
  const hasInput = input !== null && input !== undefined
  const hasOutput = "output" in toolPart && toolPart.output !== undefined
  const resultText = hasOutput
    ? formatValue(toolPart.output)
    : isError && toolPart.errorText
      ? toolPart.errorText
      : null
  const inputDiff = getInputDiff(input)
  const Icon = toolIcon(toolPart)
  const isSkill = toolPart.type === "dynamic-tool" && toolPart.toolName === "skill"
  const [copied, setCopied] = useState(false)
  const ReconnectIcon = reconnectState === "opening"
    ? LoaderCircle
    : reconnectState === "authorization_opened"
      ? ExternalLink
      : RefreshCcw

  const handleCopyResult = useCallback(async () => {
    if (resultText === null) return
    try {
      await navigator.clipboard.writeText(resultText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard access can be unavailable outside a secure browser context.
    }
  }, [resultText])

  return (
    <Collapsible className={className} defaultOpen={defaultOpen}>
      <div className="flex min-w-0 items-center gap-2" aria-live="polite">
        <CollapsibleTrigger
          className="group text-muted-foreground hover:text-foreground flex min-w-0 flex-1 cursor-pointer items-center justify-start gap-2 overflow-hidden text-start text-sm transition-colors"
        >
          <span className="inline-flex size-4 shrink-0 items-center justify-center">
            {inFlight ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : isError ? (
              <CircleAlert className="text-destructive size-4" />
            ) : (
              <Icon className={cn("size-3.5", isSkill && "text-violet-11")} />
            )}
          </span>
          <span className="min-w-0 truncate">{label}</span>
          {dismissed ? (
            <span className="shrink-0 text-xs">{t("question_modal.dismissed")}</span>
          ) : null}
          {isError && !errorAttribution ? (
            <span className="text-destructive shrink-0 text-xs">{t("capability.failed")}</span>
          ) : null}
          {errorAttribution ? (
            <span
              className={cn(
                "shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none transition-colors",
                reconnectAction && reconnectState === "connected"
                  ? "border-green-7/30 bg-green-3/50 text-green-11"
                  : reconnectAction && reconnectState === "failed"
                    ? "border-destructive/30 bg-destructive/5 text-destructive"
                    : reconnectAction
                      ? "border-amber-7/30 bg-amber-3/50 text-amber-11"
                      : "border-border/70 text-muted-foreground",
              )}
              title={`${errorAttribution.confidence === "Confirmed" ? t("capability.attribution.confirmed") : t("capability.attribution.inferred")}: ${errorAttribution.description}`}
              aria-label={t("capability.attribution.aria_label", {
                label: errorAttribution.label,
                confidence: errorAttribution.confidence === "Confirmed"
                  ? t("capability.attribution.confirmed")
                  : t("capability.attribution.inferred"),
              })}
            >
              {errorAttribution.label}
            </span>
          ) : null}
        </CollapsibleTrigger>
        {reconnectAction && onReconnect ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            className={cn(
              "h-7 shrink-0 gap-1.5 rounded-lg px-2.5 font-semibold shadow-none before:shadow-none",
              reconnectState === "connected"
                ? "border-green-7/40 bg-green-3/60 text-green-11 hover:border-green-7/60 hover:bg-green-4/70"
                : reconnectState === "failed"
                  ? "border-destructive/30 bg-destructive/5 text-destructive hover:border-destructive/50 hover:bg-destructive/10"
                  : "border-amber-7/40 bg-amber-3/60 text-amber-11 hover:border-amber-7/60 hover:bg-amber-4/70",
            )}
            data-testid="chat-mcp-reconnect-action"
            disabled={reconnectPresentation?.disabled}
            title={`${reconnectPresentation?.buttonLabel} ${reconnectAction.connectionName}`}
            aria-label={`${reconnectPresentation?.buttonLabel} ${reconnectAction.connectionName}`}
            onClick={() => void handleReconnect()}
          >
            <ReconnectIcon
              data-icon="inline-start"
              className={cn("size-3.5", reconnectState === "opening" && "animate-spin")}
              aria-hidden="true"
            />
            {reconnectPresentation?.buttonLabel}
          </Button>
        ) : null}
      </div>
      {isError ? <PermissionNotice errors={[toolPart.errorText]} /> : null}
      {reconnectError ? (
        <p className="mt-1 text-xs text-destructive" role="alert">{reconnectError}</p>
      ) : null}
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden text-sm transition-[height] duration-150 ease-out data-starting-style:h-0 data-ending-style:h-0 [&[hidden]:not([hidden='until-found'])]:hidden">
        <div className="bg-muted relative mt-2 flex flex-col gap-2 rounded-lg p-2 pr-10 text-xs">
          {resultText !== null ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="absolute right-2 top-2"
              data-testid="tool-result-copy-action"
              title={copied ? t("tool.copy.copied") : t("tool.copy.result")}
              aria-label={copied ? t("tool.copy.result_copied") : t("tool.copy.result")}
              onClick={() => void handleCopyResult()}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            </Button>
          ) : null}
          {hasInput ? (
            inputDiff !== null ? (
              <DiffLines diff={inputDiff} />
            ) : (
              <pre className="whitespace-pre-wrap wrap-break-word">
                {formatValue(input)}
              </pre>
            )
          ) : null}
          {hasOutput ? (
            isDiffText(toolPart.output) ? (
              <DiffLines diff={toolPart.output} />
            ) : (
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap wrap-break-word opacity-80">
                {formatValue(toolPart.output)}
              </pre>
            )
          ) : null}
          {isError && toolPart.errorText ? (
            <pre className="text-destructive max-h-60 overflow-auto whitespace-pre-wrap wrap-break-word">
              {toolPart.errorText}
            </pre>
          ) : null}
          {inFlight && !hasInput ? (
            <span className="text-muted-foreground">{t("tool.waiting_for_input")}</span>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export { Tool }
