/** @jsxImportSource react */
import { Clock3 } from "lucide-react";
import type { ScheduledTaskIndicator } from "@openwork/types/scheduled-tasks";

import { DotMatrixLoader } from "@/components/ui/dot-matrix-loader";
import { cn } from "@/lib/utils";

export type VisibleTaskIndicator = Exclude<ScheduledTaskIndicator, null>;

const COLORS: Record<VisibleTaskIndicator, string> = {
  scheduled: "text-blue-9",
  running: "text-sidebar-foreground",
  result: "text-[#2FBE54]",
  attention: "text-[#E8933A]",
  failed: "text-red-9",
  paused: "text-gray-9",
};

/** Clock of a scheduled task; the dot-matrix loader takes its place while it runs. */
export function TaskClock({ indicator, label, className }: {
  indicator: VisibleTaskIndicator;
  label: string;
  className?: string;
}) {
  if (indicator === "running") {
    return <DotMatrixLoader data-task-clock="running" label={label} className={cn(COLORS.running, className)} />;
  }
  return (
    <span
      role="img"
      data-task-clock={indicator}
      aria-label={label}
      title={label}
      className={cn("inline-flex shrink-0", COLORS[indicator], className)}
    >
      <Clock3 aria-hidden="true" className="size-3.5" strokeWidth={2.4} />
    </span>
  );
}
