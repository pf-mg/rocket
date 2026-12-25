import type { OpenworkDiskSpace, OpenworkDiskSpaceReport } from "@/app/lib/openwork-server";

export const DISK_ALERTS_KEY = "openwork:disk-space-alerts:v1";

/** While space stays low, remind once a day instead of on every launch. */
export const DISK_REMINDER_MS = 24 * 60 * 60 * 1000;

/** Extra space needed to call a disk recovered, so it doesn't flip at the limit. */
const RECOVERY_RATIO = 1.1;

/** `free` is how much space there was when the person was last warned. */
export type DiskAlert = { level: "low" | "critical"; at: number; free: number };
export type DiskAlerts = Record<string, DiskAlert>;

export type DiskAlertPlan = {
  alerts: DiskAlerts;
  /** Disks to warn about now. */
  notify: OpenworkDiskSpace[];
  /** Disks that recovered, whose warning can leave the screen. */
  recovered: string[];
};

/**
 * Decides which disks deserve a warning now: the first time a disk runs low,
 * when it gets worse, and once a day while it stays low. A disk missing from
 * the report (unplugged, or an unreachable share) keeps its state.
 */
export function planDiskAlerts(
  previous: DiskAlerts,
  disks: OpenworkDiskSpace[],
  now: number,
): DiskAlertPlan {
  const alerts: DiskAlerts = { ...previous };
  const notify: OpenworkDiskSpace[] = [];
  const recovered: string[] = [];

  for (const disk of disks) {
    const last = alerts[disk.id];
    if (disk.level === "ok") {
      if (last && disk.freeBytes >= last.free * RECOVERY_RATIO) {
        delete alerts[disk.id];
        recovered.push(disk.id);
      }
      continue;
    }
    const worse = last?.level === "low" && disk.level === "critical";
    if (last && !worse && now - last.at < DISK_REMINDER_MS) continue;
    alerts[disk.id] = { level: disk.level, at: now, free: disk.freeBytes };
    notify.push(disk);
  }
  return { alerts, notify, recovered };
}

export function parseDiskAlerts(raw: string | null): DiskAlerts {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return {};
    const alerts: DiskAlerts = {};
    for (const [id, entry] of Object.entries(value)) {
      if (typeof entry !== "object" || entry === null) continue;
      const { level, at, free } = entry as Partial<DiskAlert>;
      if (level !== "low" && level !== "critical") continue;
      if (typeof at === "number" && typeof free === "number") alerts[id] = { level, at, free };
    }
    return alerts;
  } catch {
    return {};
  }
}

export function formatFreeSpace(bytes: number, locale: string): string {
  const gigabytes = bytes / 1_000_000_000;
  const [value, unit] = gigabytes >= 1 ? [gigabytes, "GB"] : [bytes / 1_000_000, "MB"];
  // Rounds down so the text never promises more space than there is.
  const digits = unit === "GB" ? 1 : 0;
  const rounded = Math.floor(value * 10 ** digits) / 10 ** digits;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(rounded)} ${unit}`;
}

/** Older servers have no such route and other hosts may answer differently. */
export function isDiskSpaceReport(value: unknown): value is OpenworkDiskSpaceReport {
  return typeof value === "object" && value !== null && Array.isArray(Reflect.get(value, "disks"));
}
