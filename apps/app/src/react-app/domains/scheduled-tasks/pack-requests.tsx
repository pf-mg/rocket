/** @jsxImportSource react */
import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import type { ScheduledTaskPackDecision, ScheduledTaskRun, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { describeWanted, packNames, packRequests, type PackRequest } from "@/app/lib/permission-packs";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { ScriptsWarningModal } from "@/react-app/design-system/permission-packs-field";
import { useTaskAction } from "./task-actions";
import { formatCount } from "./task-format";

/** What the model wanted and the task does not allow, with the way to allow it. */
export function PackRequests({ task, run, denials }: {
  task: ScheduledTaskView;
  run: ScheduledTaskRun;
  denials: Parameters<typeof packRequests>[1];
}) {
  const { busy, run: change } = useTaskAction();
  const [confirming, setConfirming] = useState<PackRequest | null>(null);
  const decide = ({ packs }: PackRequest, action: ScheduledTaskPackDecision["action"]) =>
    void change((client) => client.decideScheduledTaskPacks(task.workspaceId, task.id, {
      action, packs, runId: run.id, ...(packs.includes("scripts") ? { confirmScripts: true } : {}),
    }));
  // A run stopped by hand is not taken up again from here.
  const repeats = run.status !== "cancelled";
  return (
    <>
      {packRequests(task, denials).map((request) => {
        const files = request.files + request.done;
        return (
          <div
            key={request.packs.join()}
            className="mt-2.5 rounded-xl border border-amber-7/50 bg-amber-2/40 p-3 text-[13px]"
            role="status"
            data-pack-request={request.packs.join(",")}
          >
            <p className="flex gap-2">
              <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-11" />
              <span>
                {files > 0
                  ? t(files === 1 ? "packs.request_file" : "packs.request_files", { wanted: describeWanted(request.actions), count: formatCount(files) })
                  : t("packs.request", { wanted: describeWanted(request.actions) })}
                {" "}{t("packs.request_needs", { packs: packNames(request.packs) })}
                {run.batch && !run.batch.test && request.done > 0 ? ` ${t("packs.request_done", { count: formatCount(request.done) })}` : ""}
              </span>
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5 pl-6">
              <Button
                size="xs"
                disabled={busy}
                data-pack-allow
                onClick={() => (request.packs.includes("scripts") ? setConfirming(request) : decide(request, "allow"))}
              >
                {t(repeats && (!run.batch || run.batch.test || request.files > 0) ? "packs.allow_repeat" : "packs.allow")}
              </Button>
              <Button size="xs" variant="outline" disabled={busy} data-pack-keep onClick={() => decide(request, "keep")}>{t("packs.keep_blocked")}</Button>
            </div>
          </div>
        );
      })}
      <ScriptsWarningModal
        open={confirming !== null}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (confirming) decide(confirming, "allow");
          setConfirming(null);
        }}
      />
    </>
  );
}
