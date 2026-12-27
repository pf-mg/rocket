/** @jsxImportSource react */
import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { ScheduledTaskPack } from "@openwork/types/scheduled-tasks";

import { PERMISSION_PACKS, sortPacks, WEB_PACKS } from "@/app/lib/permission-packs";
import { Checkbox } from "@/components/ui/checkbox";
import { t } from "@/i18n";
import { ConfirmModal } from "./modals/confirm-modal";

/** Running scripts is only turned on after its warning is accepted. */
export function ScriptsWarningModal({ open, onConfirm, onCancel }: { open: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <ConfirmModal
      open={open}
      title={t("packs.scripts_confirm_title")}
      message={t("packs.scripts_warning")}
      confirmLabel={t("packs.scripts_confirm")}
      cancelLabel={t("common.cancel")}
      variant="danger"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

export function PermissionPacksField({ packs, onChange, programs, shown = PERMISSION_PACKS }: {
  packs: readonly ScheduledTaskPack[];
  onChange: (packs: ScheduledTaskPack[]) => void;
  /** Programs of each pack found on this computer. */
  programs?: Partial<Record<ScheduledTaskPack, string[]>>;
  shown?: readonly ScheduledTaskPack[];
}) {
  const [confirming, setConfirming] = useState(false);
  const toggle = (pack: ScheduledTaskPack, on: boolean) => {
    if (pack === "scripts" && on) return setConfirming(true);
    onChange(on ? sortPacks([...packs, pack]) : packs.filter((entry) => entry !== pack));
  };
  return (
    <>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border" data-permission-packs>
        {shown.map((pack) => {
          const on = packs.includes(pack);
          // The other packs use what every system has.
          const found = pack === "convert" || pack === "scripts" ? programs?.[pack] : undefined;
          const warning = pack === "scripts" ? "packs.scripts_warning" : WEB_PACKS.includes(pack) ? "packs.web_warning" : null;
          return (
            <li key={pack} data-permission-pack={pack} data-on={on}>
              <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-sm hover:bg-muted/40">
                <Checkbox className="mt-0.5" checked={on} onCheckedChange={(value) => toggle(pack, value === true)} />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{t(`packs.${pack}`)}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{t(`packs.${pack}_description`)}</span>
                  {found ? (
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={found.join(", ")} data-pack-programs>
                      {found.length ? t("packs.programs", { list: found.join(", ") }) : t("packs.no_programs")}
                    </span>
                  ) : null}
                  {on && warning ? (
                    <span className="mt-1 flex gap-1.5 text-xs text-amber-11" data-pack-warning>
                      <AlertTriangle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                      <span>{t(warning)}</span>
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <ScriptsWarningModal
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          onChange(sortPacks([...packs, "scripts"]));
        }}
      />
    </>
  );
}
