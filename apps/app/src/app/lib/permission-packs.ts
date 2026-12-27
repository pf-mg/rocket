import type { ScheduledTaskDenial, ScheduledTaskPack, ScheduledTaskView } from "@openwork/types/scheduled-tasks";

import { t } from "@/i18n";

export const PERMISSION_PACKS: readonly ScheduledTaskPack[] = ["consult", "organize", "convert", "web", "browser", "scripts"];
/** These two are operations of the workspace; the others check commands. */
export const WEB_PACKS: readonly ScheduledTaskPack[] = ["web", "browser"];

const WANTED = new Set([
  "list", "read", "search", "inspect", "create_folder", "copy", "move", "rename", "convert", "query_data", "run_script", "web", "browser",
]);

export function sortPacks(packs: Iterable<string>): ScheduledTaskPack[] {
  const chosen = new Set(packs);
  return PERMISSION_PACKS.filter((pack) => chosen.has(pack));
}

export function joinWords(words: string[]): string {
  return new Intl.ListFormat(t("packs.list_locale"), { type: "conjunction" }).format(words);
}

export function packNames(packs: readonly ScheduledTaskPack[]): string {
  return joinWords(packs.map((pack) => `“${t(`packs.${pack}`)}”`));
}

/** "listar uma pasta e ler um arquivo" */
export function describeWanted(actions: readonly string[]): string {
  return joinWords([...new Set(actions.map((action) => t(`packs.wanted_${WANTED.has(action) ? action : "other"}`)))]);
}

export type PackRequest = { packs: ScheduledTaskPack[]; actions: string[]; files: number; done: number };

/** One request for each set of packs, leaving out what is on or was already refused. */
export function packRequests(
  task: Pick<ScheduledTaskView, "packs" | "keptBlocked">,
  denials: ReadonlyArray<Pick<ScheduledTaskDenial, "action" | "packs"> & { files?: number; done?: number }>,
): PackRequest[] {
  const requests = new Map<string, PackRequest>();
  for (const { action, packs, files = 0, done = 0 } of denials) {
    const missing = packs.filter((pack) => !task.packs?.includes(pack));
    if (missing.length === 0 || missing.some((pack) => task.keptBlocked?.includes(pack))) continue;
    const key = missing.join();
    const request = requests.get(key) ?? { packs: missing, actions: [], files: 0, done: 0 };
    requests.set(key, request);
    if (!request.actions.includes(action)) request.actions.push(action);
    // The same file may have wanted two things.
    request.files = Math.max(request.files, files);
    request.done = Math.max(request.done, done);
  }
  return [...requests.values()];
}

/** What the server adds to a refusal so the conversation can explain it. */
export function parseDenial(errorText: string): { packs: ScheduledTaskPack[]; action: string; fault: string } | null {
  const match = /\[permission packs=([a-z,]+) action=([a-z_]+) fault=([a-z_]+)\]/.exec(errorText);
  return match ? { packs: sortPacks(match[1]!.split(",")), action: match[2]!, fault: match[3]! } : null;
}
