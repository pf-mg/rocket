import { afterEach, describe, expect, test } from "bun:test";

import type { OpenworkDiskSpace } from "../src/app/lib/openwork-server";
import { setLocale } from "../src/i18n";
import {
  DISK_REMINDER_MS,
  formatFreeSpace,
  parseDiskAlerts,
  planDiskAlerts,
} from "../src/react-app/shell/disk-space-alerts";
import { diskWarningText } from "../src/react-app/shell/disk-space-monitor";

const GB = 1_000_000_000;

function disk(level: OpenworkDiskSpace["level"], id = "D:"): OpenworkDiskSpace {
  const freeBytes = { ok: 20, low: 8.29, critical: 1 }[level] * GB;
  return { id, label: id, freeBytes, totalBytes: 500 * GB, level, uses: ["models", "workspaces"] };
}

describe("disk space alerts", () => {
  test("warns once, again when it gets worse, and again after a day", () => {
    const first = planDiskAlerts({}, [disk("low")], 0);
    expect(first.notify).toHaveLength(1);
    expect(planDiskAlerts(first.alerts, [disk("low")], 60_000).notify).toHaveLength(0);

    const worse = planDiskAlerts(first.alerts, [disk("critical")], 60_000);
    expect(worse.notify).toHaveLength(1);
    expect(planDiskAlerts(worse.alerts, [disk("low")], 120_000).notify).toHaveLength(0);
    expect(planDiskAlerts(worse.alerts, [disk("critical")], 60_000 + DISK_REMINDER_MS).notify).toHaveLength(1);
  });

  test("clears the warning when space is back and warns anew later", () => {
    const low = planDiskAlerts({}, [disk("low")], 0);
    const ok = planDiskAlerts(low.alerts, [disk("ok")], 1);
    expect(ok.recovered).toEqual(["D:"]);
    expect(ok.alerts).toEqual({});
    expect(planDiskAlerts(ok.alerts, [disk("low")], 2).notify).toHaveLength(1);
  });

  test("does not repeat the warning when space hovers around the limit", () => {
    const low = planDiskAlerts({}, [{ ...disk("low"), freeBytes: 9.9 * GB }], 0);
    const hovering = planDiskAlerts(low.alerts, [{ ...disk("ok"), freeBytes: 10.1 * GB }], 1);
    expect(hovering.recovered).toEqual([]);
    expect(planDiskAlerts(hovering.alerts, [disk("low")], 2).notify).toHaveLength(0);
  });

  test("tracks disks separately and remembers one that is unplugged", () => {
    const low = planDiskAlerts({}, [disk("low")], 0);
    const other = planDiskAlerts(low.alerts, [disk("low", "E:")], 1);
    expect(other.notify.map((entry) => entry.id)).toEqual(["E:"]);
    expect(other.recovered).toEqual([]);
    expect(planDiskAlerts(other.alerts, [disk("low")], 2).notify).toHaveLength(0);
  });

  test("ignores corrupt stored state", () => {
    expect(parseDiskAlerts("{")).toEqual({});
    expect(parseDiskAlerts('{"a":{"level":"low","at":1,"free":5},"b":{"level":"x","at":1,"free":5},"c":null}')).toEqual({
      a: { level: "low", at: 1, free: 5 },
    });
  });
});

describe("disk space text", () => {
  afterEach(() => setLocale("pt-BR"));

  test("formats free space without rounding up", () => {
    expect(formatFreeSpace(8.29 * GB, "pt-BR")).toBe("8,2 GB");
    expect(formatFreeSpace(8.29 * GB, "en")).toBe("8.2 GB");
    expect(formatFreeSpace(0.4999 * GB, "en")).toBe("499 MB");
  });

  test("names the disk and what it holds in Portuguese and English", () => {
    setLocale("pt-BR");
    expect(diskWarningText(disk("low"))).toEqual({
      title: "Pouco espaço em disco: 8,2 GB livres",
      body: "O disco D: guarda modelos locais e workspaces com o índice do RAG. Libere espaço para o Rocket continuar funcionando.",
    });
    setLocale("en");
    expect(diskWarningText({ ...disk("critical"), label: null })).toEqual({
      title: "Disk almost out of space: 1 GB free",
      body: "The system disk holds local models and workspaces with their RAG index. Free up space so Rocket can keep working.",
    });
  });
});
