"use client"

import { ShieldAlert } from "lucide-react"

import { describeWanted, packNames, parseDenial, sortPacks } from "@/app/lib/permission-packs"
import { useOptionalMessageList } from "@/components/chat/message-list-provider"
import { Button } from "@/components/ui/button"
import { t } from "@/i18n"

/** Says in plain words what the permissions of the workspace refused. */
export function PermissionNotice({ errors }: { errors: Array<string | null | undefined> }) {
  const messages = useOptionalMessageList()
  const denials = errors.flatMap((error) => (error ? parseDenial(error) ?? [] : []))
  if (denials.length === 0) return null
  const allowable = denials.filter((denial) => denial.packs.length > 0)
  const packs = sortPacks(allowable.flatMap((denial) => denial.packs))
  const wanted = describeWanted((allowable.length ? allowable : denials).map((denial) => denial.action))
  return (
    <div
      className="mt-1.5 flex flex-wrap items-center gap-2 rounded-xl border border-amber-7/40 bg-amber-3/30 px-3 py-2 text-xs"
      role="status"
      data-permission-notice={packs.join(",") || "none"}
    >
      <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0 text-amber-11" />
      <span className="min-w-0 flex-1 basis-60">
        {packs.length
          ? t("packs.chat_denied", { wanted, packs: packNames(packs) })
          : t("packs.chat_refused", { wanted, reason: t(`packs.fault_${FAULTS.has(denials[0]!.fault) ? denials[0]!.fault : "other"}`) })}
      </span>
      {packs.length && messages ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => messages.dispatchAction({ target: "settings", action: "open", section: "permissions" })}
        >
          {t("packs.open_settings")}
        </Button>
      ) : null}
    </div>
  )
}

const FAULTS = new Set(["outside", "protected", "exists", "syntax", "option", "unknown"])
