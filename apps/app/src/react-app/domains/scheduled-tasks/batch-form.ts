import type { ScheduledTaskBatch, ScheduledTaskBatchInput, ScheduledTaskBatchOutput } from "@openwork/types/scheduled-tasks";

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
  allowWeb: boolean;
};

export function batchToForm(batch: ScheduledTaskBatch | null): BatchForm {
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
    // Batches from before the option keep what they had.
    allowWeb: batch ? batch.allowWeb !== false : false,
  };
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
    allowWeb: form.allowWeb,
  };
}
