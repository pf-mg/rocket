"use memo";

import * as React from "react"
import { Globe, ShieldCheck } from "lucide-react"

import type { BrowserScope } from "@/app/lib/desktop"
import { Message } from "@/components/ui/message"
import { toast } from "@/components/ui/sonner"
import { t } from "@/i18n"

interface BrowserScopeLineProps {
  scope: BrowserScope
  /** The agent has just been kept from opening another browser. */
  blocked: boolean
  onChange: (scope: BrowserScope) => Promise<void>
}

/**
 * Says where the agent is browsing, in the conversation itself, and lets the
 * person switch while it works.
 */
export function BrowserScopeLine({ scope, blocked, onChange }: BrowserScopeLineProps) {
  const [saving, setSaving] = React.useState(false)
  const external = scope === "external"
  const Icon = external ? Globe : ShieldCheck

  const toggle = async () => {
    setSaving(true)
    try {
      await onChange(external ? "builtin" : "external")
    } catch {
      toast.error(t("browser_scope.change_failed"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Message className="not-prose mx-auto flex w-full max-w-3xl flex-col items-start px-2 md:px-10">
      <div
        data-browser-scope={scope}
        className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground"
      >
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span role="status" className="min-w-0">
          {t(external ? "browser_scope.external" : blocked ? "browser_scope.blocked" : "browser_scope.builtin")}
        </span>
        <span aria-hidden="true" className="text-muted-foreground/60">·</span>
        <button
          type="button"
          disabled={saving}
          onClick={() => void toggle()}
          className="cursor-pointer font-medium text-foreground underline-offset-2 transition-colors hover:underline disabled:cursor-default disabled:opacity-60"
        >
          {t(external ? "browser_scope.restrict" : "browser_scope.allow")}
        </button>
      </div>
    </Message>
  )
}
