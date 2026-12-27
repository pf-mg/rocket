import type {
  ScheduledTaskBatch,
  ScheduledTaskBatchInput,
  ScheduledTaskBatchOutput,
  ScheduledTaskPack,
  ScheduledTaskView,
} from "@openwork/types/scheduled-tasks";

import { sortPacks, WEB_PACKS } from "@/app/lib/permission-packs";

/** What the person fills in the "Run type" step. */
export type BatchForm = {
  target: "prompt" | "files";
  sourceKind: "folder" | "files";
  folder: string;
  paths: string[];
  /** Empty accepts every type. */
  extensions: string[];
  recursive: boolean;
  output: ScheduledTaskBatchOutput;
  editOriginals: boolean;
  /** Null follows the schedule until the person chooses. */
  moveProcessed: boolean | null;
  onlyChanged: boolean;
  allowConnectors: boolean;
};

export function batchToForm(batch: ScheduledTaskBatch | null, packs?: ScheduledTaskPack[]): BatchForm {
  const source = batch?.source;
  return {
    target: batch ? "files" : "prompt",
    sourceKind: source?.kind ?? "folder",
    folder: source?.kind === "folder" ? source.path : "",
    paths: source?.kind === "files" ? [...source.paths] : [],
    extensions: source?.kind === "folder" ? [...source.extensions] : [],
    recursive: source?.kind === "folder" ? source.recursive : false,
    output: batch?.output ?? "answer",
    editOriginals: batch?.editOriginals ?? false,
    moveProcessed: batch?.moveProcessed ?? null,
    onlyChanged: batch?.onlyChanged ?? true,
    allowConnectors: batch ? batchConnectors(batch, packs) : false,
  };
}

/** Batches from before the option keep what they had. */
export function batchConnectors(batch: ScheduledTaskBatch, packs?: ScheduledTaskPack[]): boolean {
  return batch.allowConnectors ?? (packs ? false : batch.allowWeb !== false);
}

/** The packs that describe what a task from before them can do. */
export function taskPacks(task: Pick<ScheduledTaskView, "packs" | "policy" | "batch">): ScheduledTaskPack[] {
  if (task.packs) return task.packs;
  return task.batch?.allowWeb === false ? [] : WEB_PACKS.filter((pack) => task.policy.operations.includes(pack));
}

/** What a new task starts with. The internet is a choice in batches; scripts, always. */
export function initialPacks(workspace: ScheduledTaskPack[] | undefined, overFiles: boolean): ScheduledTaskPack[] {
  return sortPacks(["consult", ...(workspace ?? []).filter((pack) => pack !== "scripts" && !(overFiles && WEB_PACKS.includes(pack)))]);
}

/** Where the system pickers open: the chosen folder while it exists, or the workspace. */
export function pickerFolder(folder: string, issue: string | undefined, workspacePath: string | undefined): string | undefined {
  const path = folder && issue !== "source_unavailable" ? folder : workspacePath;
  // The Windows dialog ignores a path with forward slashes.
  return path && /^(?:[a-z]:|\/\/)/i.test(path) ? path.replaceAll("/", "\\") : path || undefined;
}

/** Files leave the folder by default only when it will be read again. */
export function movesProcessed(form: BatchForm, repeats: boolean): boolean {
  return form.moveProcessed ?? repeats;
}

/** Null while there is nothing to read. */
export function formToBatch(form: BatchForm, repeats: boolean): ScheduledTaskBatchInput | null {
  if (form.target !== "files") return null;
  const folder = form.folder.trim();
  if (form.sourceKind === "folder" ? !folder : form.paths.length === 0) return null;
  return {
    source: form.sourceKind === "folder"
      ? { kind: "folder", path: folder, extensions: [...form.extensions].sort(), recursive: form.recursive }
      : { kind: "files", paths: form.paths },
    output: form.output,
    editOriginals: form.editOriginals,
    moveProcessed: movesProcessed(form, repeats),
    onlyChanged: form.onlyChanged,
    allowConnectors: form.allowConnectors,
  };
}
