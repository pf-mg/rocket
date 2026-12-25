import { useEffect } from "react";

import { createOpenworkServerClient, type OpenworkDiskSpace } from "@/app/lib/openwork-server";
import { toast } from "@/components/ui/sonner";
import { currentLocale, t } from "@/i18n";
import {
  DISK_ALERTS_KEY,
  formatFreeSpace,
  isDiskSpaceReport,
  parseDiskAlerts,
  planDiskAlerts,
  type DiskAlerts,
} from "./disk-space-alerts";
import { notifyEvent } from "./notifications";
import { resolveOpenworkConnection } from "./openwork-connection";

const CHECK_INTERVAL_MS = 60_000;
/** The local server is still starting when the app opens. */
const RETRY_INTERVAL_MS = 5_000;

const toastId = (diskId: string) => `disk-space-${diskId}`;

function readAlerts(): DiskAlerts {
  try {
    return parseDiskAlerts(window.localStorage.getItem(DISK_ALERTS_KEY));
  } catch {
    return {};
  }
}

function writeAlerts(alerts: DiskAlerts): void {
  try {
    window.localStorage.setItem(DISK_ALERTS_KEY, JSON.stringify(alerts));
  } catch { /* localStorage unavailable */ }
}

export function diskWarningText(disk: OpenworkDiskSpace): { title: string; body: string } {
  const locale = currentLocale();
  const uses = disk.uses.map((use) => t(`disk_space.use_${use}`));
  return {
    title: t(`disk_space.${disk.level === "critical" ? "critical" : "low"}_title`, {
      free: formatFreeSpace(disk.freeBytes, locale),
    }),
    body: t("disk_space.body", {
      disk: disk.label ? t("disk_space.named_disk", { name: disk.label }) : t("disk_space.system_disk"),
      uses: new Intl.ListFormat(locale, { type: "conjunction" }).format(uses),
    }),
  };
}

function warn(disk: OpenworkDiskSpace): void {
  const { title, body } = diskWarningText(disk);
  const critical = disk.level === "critical";
  notifyEvent({
    kind: "system",
    severity: critical ? "error" : "warning",
    title,
    body,
    dedupeKey: toastId(disk.id),
  });
  const show = critical ? toast.error : toast.warning;
  // Stays until closed: the person may be away while a model downloads.
  show(title, { id: toastId(disk.id), description: body, duration: Number.POSITIVE_INFINITY });
}

/**
 * Warns before a disk that Rocket depends on fills up. The server measures the
 * disks, because it is the one that writes the index and the app data.
 */
export function DiskSpaceMonitor() {
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    // A simulated disk must warn on every launch and leave no trace behind.
    let simulatedAlerts: DiskAlerts = {};

    const check = async (): Promise<boolean> => {
      const connection = await resolveOpenworkConnection();
      if (!connection.normalizedBaseUrl || !connection.resolvedToken) return false;
      const report: unknown = await createOpenworkServerClient({
        baseUrl: connection.normalizedBaseUrl,
        token: connection.resolvedToken,
      }).getDiskSpace();
      if (stopped || !isDiskSpaceReport(report)) return true;

      const plan = planDiskAlerts(
        report.simulated ? simulatedAlerts : readAlerts(),
        report.disks,
        Date.now(),
      );
      if (report.simulated) simulatedAlerts = plan.alerts;
      else writeAlerts(plan.alerts);
      for (const id of plan.recovered) toast.dismiss(toastId(id));
      for (const disk of plan.notify) warn(disk);
      return true;
    };

    const run = async () => {
      const connected = await check().catch(() => true);
      if (!stopped) timer = window.setTimeout(run, connected ? CHECK_INTERVAL_MS : RETRY_INTERVAL_MS);
    };
    void run();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  return null;
}
