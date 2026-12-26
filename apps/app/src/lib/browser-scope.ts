import { useCallback, useEffect, useState } from "react"
import type { UIMessage } from "ai"

import type { BrowserScope } from "@/app/lib/desktop"

/**
 * Opens the refusal the engine plugin returns when the agent tries another
 * browser. Keep in sync with
 * apps/server/src/opencode-plugins/openwork-chrome-devtools.ts.
 */
const BUILTIN_BROWSER_ONLY = "[builtin_browser_only]"

const BUILTIN_BROWSER_TOOLS = new Set([
  "browser_tabs",
  "browser_open",
  "browser_observe",
  "browser_act",
  "browser_extract",
  "browser_navigate",
  "browser_download",
])

export type BrowserActivity = {
  /** The agent used Rocket's browser or was kept from opening another one. */
  used: boolean
  /** The agent's latest browser step was a refused external browser. */
  blocked: boolean
}

export function browserActivity(messages: UIMessage[]): BrowserActivity {
  const activity: BrowserActivity = { used: false, blocked: false }
  for (const message of messages) {
    if (message.role !== "assistant") continue
    for (const part of message.parts) {
      if (part.type !== "dynamic-tool") continue
      if (BUILTIN_BROWSER_TOOLS.has(part.toolName)) {
        activity.used = true
        activity.blocked = false
      } else if (part.state === "output-error" && part.errorText.includes(BUILTIN_BROWSER_ONLY)) {
        activity.used = true
        activity.blocked = true
      }
    }
  }
  return activity
}

function browserBridge() {
  return typeof window === "undefined" ? undefined : window.__OPENWORK_ELECTRON__?.browser
}

/**
 * Where this conversation's agent may browse, or null while unknown and
 * outside the desktop app. The desktop process owns the value; it is asked
 * for on every agent action, so a change applies to the next one.
 */
export function useBrowserScope(sessionId: string) {
  const [state, setState] = useState<{ sessionId: string; scope: BrowserScope } | null>(null)

  useEffect(() => {
    const bridge = browserBridge()
    if (!bridge?.getScope || !sessionId) return
    let active = true
    const unsubscribe = bridge.onScopeChange?.((change) => {
      if (change.sessionId !== sessionId) return
      // A change is newer than the first read, which may still be on its way.
      active = false
      setState({ sessionId, scope: change.scope })
    })
    bridge.getScope(sessionId).then((scope) => {
      if (active) setState({ sessionId, scope })
    }).catch(() => {
      // Without an answer the line stays hidden; the restriction still holds.
    })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [sessionId])

  const setScope = useCallback(async (scope: BrowserScope) => {
    const bridge = browserBridge()
    if (!bridge?.setScope) throw new Error("The desktop bridge is unavailable.")
    const saved = await bridge.setScope(sessionId, scope)
    setState({ sessionId, scope: saved })
  }, [sessionId])

  return { scope: state?.sessionId === sessionId ? state.scope : null, setScope }
}
