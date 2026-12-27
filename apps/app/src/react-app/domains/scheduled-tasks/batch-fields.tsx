/** @jsxImportSource react */
import { useState } from "react";
import { FileText, FolderOpen, Loader2, ShieldAlert } from "lucide-react";
import type { ScheduledTaskBatchPreview, ScheduledTaskPack, ScheduledTaskPreview } from "@openwork/types/scheduled-tasks";

import { pickDirectory, pickFile } from "@/app/lib/desktop";
import type { OpenworkServerClient } from "@/app/lib/openwork-server";
import { isDesktopRuntime } from "@/app/lib/runtime-env";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { PermissionPacksField } from "@/react-app/design-system/permission-packs-field";
import { movesProcessed, pickerFolder, type BatchForm } from "./batch-form";
import { describeIssue, describeTaskError, formatBytes, formatCount } from "./task-format";

export const SELECT_CLASS = "h-9 w-full rounded-lg border border-border bg-background px-3 text-sm";
const MAX_TYPES = 12;

function firstPath(selection: string | string[] | null | undefined): string | null {
  return (Array.isArray(selection) ? selection[0] : selection)?.trim() || null;
}

/** "Run type": the prompt once, or once for each file. */
export function BatchTargetField({ form, onChange }: { form: BatchForm; onChange: (change: Partial<BatchForm>) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{t("scheduled.about")}</legend>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("scheduled.about")}>
        {(["prompt", "files"] as const).map((target) => (
          <Button
            key={target}
            type="button"
            size="sm"
            className="h-auto flex-col items-start gap-0.5 whitespace-normal px-3 py-2 text-left"
            role="radio"
            aria-checked={form.target === target}
            variant={form.target === target ? "secondary" : "outline"}
            data-task-target={target}
            onClick={() => onChange({ target })}
          >
            <span>{t(`scheduled.about_${target}`)}</span>
            <span className="text-xs font-normal text-muted-foreground">{t(`scheduled.about_${target}_hint`)}</span>
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

export function BatchSourceFields({ form, onChange, preview, loading, workspacePath }: {
  form: BatchForm;
  onChange: (change: Partial<BatchForm>) => void;
  preview: ScheduledTaskBatchPreview | null;
  loading: boolean;
  /** Where the pickers open until a folder is chosen. */
  workspacePath?: string;
}) {
  const desktop = isDesktopRuntime();
  const [folderDraft, setFolderDraft] = useState<string | null>(null);
  const commitFolder = () => {
    if (folderDraft !== null && folderDraft.trim() !== form.folder) onChange({ folder: folderDraft.trim(), extensions: [] });
    setFolderDraft(null);
  };
  const startFolder = pickerFolder(form.folder, preview?.issue?.code, workspacePath);
  const chooseFolder = async () => {
    const path = firstPath(await pickDirectory({ title: t("scheduled.batch_choose_folder"), defaultPath: startFolder }));
    if (path) {
      setFolderDraft(null);
      onChange({ sourceKind: "folder", folder: path, extensions: [] });
    }
  };
  const chooseFiles = async () => {
    const selection = await pickFile({ title: t("scheduled.batch_choose_files"), multiple: true, defaultPath: startFolder });
    const paths = (Array.isArray(selection) ? selection : [selection]).flatMap((path) => (path ? [path] : []));
    if (paths.length) onChange({ sourceKind: "files", paths });
  };
  const types = Object.entries(preview?.types ?? {}).sort((left, right) => right[1] - left[1]);
  // A chosen type stays on screen even when its last file leaves the folder.
  for (const extension of form.extensions) if (!types.some(([name]) => name === extension)) types.push([extension, 0]);

  return (
    <div className="space-y-3 rounded-xl border border-border p-3" data-batch-source>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <Input
            aria-label={t("scheduled.batch_folder")}
            placeholder={t("scheduled.batch_folder_placeholder")}
            value={form.sourceKind === "files" ? form.paths.map((path) => path.split(/[\\/]/).pop()).join(", ") : folderDraft ?? form.folder}
            readOnly={form.sourceKind === "files"}
            title={form.sourceKind === "files" ? form.paths.join("\n") : form.folder}
            onChange={(event) => setFolderDraft(event.currentTarget.value)}
            onBlur={commitFolder}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || folderDraft === null) return;
              event.preventDefault();
              commitFolder();
            }}
          />
        </div>
        {desktop ? (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => void chooseFolder()}><FolderOpen className="size-4" />{t("scheduled.batch_choose_folder")}</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void chooseFiles()}><FileText className="size-4" />{t("scheduled.batch_choose_files")}</Button>
          </>
        ) : null}
        {form.sourceKind === "files" ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ sourceKind: "folder", paths: [] })}>{t("scheduled.batch_use_folder")}</Button>
        ) : null}
      </div>

      {form.sourceKind === "folder" && form.folder && !preview?.unauthorizedPath ? (
        <>
          {types.length > 0 ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("scheduled.batch_types")}>
              <Button type="button" size="xs" aria-pressed={form.extensions.length === 0} variant={form.extensions.length === 0 ? "secondary" : "outline"} onClick={() => onChange({ extensions: [] })}>
                {t("scheduled.batch_all_types")}
              </Button>
              {types.slice(0, Math.max(MAX_TYPES, form.extensions.length)).map(([extension, count]) => {
                const selected = form.extensions.includes(extension);
                return (
                  <Button
                    key={extension}
                    type="button"
                    size="xs"
                    aria-pressed={selected}
                    variant={selected ? "secondary" : "outline"}
                    onClick={() => onChange({
                      extensions: selected ? form.extensions.filter((entry) => entry !== extension) : [...form.extensions, extension],
                    })}
                  >
                    {extension ? `.${extension}` : t("scheduled.batch_no_extension")} ({formatCount(count)})
                  </Button>
                );
              })}
            </div>
          ) : null}
          <CheckRow checked={form.recursive} onChange={(recursive) => onChange({ recursive })} label={t("scheduled.batch_recursive")} />
        </>
      ) : null}

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite" data-batch-found={preview?.total ?? ""}>
        {loading ? <Loader2 aria-hidden="true" className="size-3 animate-spin" /> : null}
        {batchFoundText(form, preview)}
      </p>
    </div>
  );
}

function batchFoundText(form: BatchForm, preview: ScheduledTaskBatchPreview | null): string {
  if (form.sourceKind === "folder" ? !form.folder : form.paths.length === 0) return t("scheduled.batch_nothing_chosen");
  if (!preview) return t("scheduled.batch_reading");
  if (preview.unauthorizedPath) return t("scheduled.batch_not_read");
  if (preview.issue) return describeIssue(preview.issue);
  if (preview.total === 0) return t("scheduled.batch_none_found");
  return t(preview.total === 1 ? "scheduled.batch_found_one" : "scheduled.batch_found", {
    count: formatCount(preview.total),
    size: formatBytes(preview.bytes),
  });
}

/** Uses the same list of authorized folders as Settings. */
export function AuthorizeFolder({ client, workspaceId, path, onAuthorized }: {
  client: OpenworkServerClient;
  workspaceId: string;
  path: string;
  onAuthorized: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const authorize = async () => {
    setSaving(true);
    setError(null);
    try {
      const { folders } = await client.listAuthorizedFolders(workspaceId);
      await client.setAuthorizedFolders(workspaceId, [...folders, path]);
      onAuthorized();
    } catch (cause) {
      setError(describeTaskError(cause));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-7/50 bg-amber-2/40 p-3 text-sm" data-batch-authorize>
      <ShieldAlert aria-hidden="true" className="size-4 shrink-0 text-amber-11" />
      <div className="min-w-0 flex-1 basis-60">
        <p>{t("scheduled.batch_authorize", { path })}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("scheduled.batch_authorize_hint")}</p>
        {error ? <p role="alert" className="mt-1 text-xs text-red-11">{error}</p> : null}
      </div>
      <Button type="button" size="sm" disabled={saving} onClick={() => void authorize()}>{t("scheduled.batch_authorize_action")}</Button>
    </div>
  );
}

export function BatchOutputFields({ form, onChange, repeats, processedFolder }: {
  form: BatchForm;
  onChange: (change: Partial<BatchForm>) => void;
  repeats: boolean;
  processedFolder: string | null;
}) {
  return (
    <div className="space-y-3" data-batch-output>
      <div className="space-y-2">
        <Label htmlFor="scheduled-task-output">{t("scheduled.batch_output")}</Label>
        <select
          id="scheduled-task-output"
          className={SELECT_CLASS}
          value={form.output}
          onChange={(event) => {
            const { value } = event.currentTarget;
            onChange({ output: value === "files" || value === "both" ? value : "answer" });
          }}
        >
          {(["answer", "files", "both"] as const).map((output) => <option key={output} value={output}>{t(`scheduled.batch_output_${output}`)}</option>)}
        </select>
        <p className="text-xs text-muted-foreground">{t("scheduled.batch_output_hint")}</p>
      </div>
      <div className="space-y-2.5">
        <CheckRow
          checked={movesProcessed(form, repeats)}
          onChange={(moveProcessed) => onChange({ moveProcessed })}
          label={t("scheduled.batch_move", { folder: processedFolder?.split(/[\\/]/).pop() ?? t("scheduled.batch_processed_folder") })}
        />
        {repeats ? <CheckRow checked={form.onlyChanged} onChange={(onlyChanged) => onChange({ onlyChanged })} label={t("scheduled.batch_only_changed")} /> : null}
        <CheckRow checked={form.editOriginals} onChange={(editOriginals) => onChange({ editOriginals })} label={t("scheduled.batch_edit_originals")} />
      </div>
    </div>
  );
}

/** What the model may use in this task. */
export function TaskPacksField({ packs, onChange, preview, connectors }: {
  packs: ScheduledTaskPack[];
  onChange: (packs: ScheduledTaskPack[]) => void;
  preview: ScheduledTaskPreview | null;
  /** Null when the task is not a batch. */
  connectors: { checked: boolean; onChange: (value: boolean) => void } | null;
}) {
  return (
    <fieldset className="min-w-0 space-y-2.5">
      <legend className="mb-1 text-sm font-medium">{t("scheduled.packs_title")}</legend>
      <p className="text-xs text-muted-foreground">{t("scheduled.packs_hint")}</p>
      {preview && !preview.packs ? <p className="text-xs text-amber-11">{t("scheduled.packs_restart")}</p> : null}
      <PermissionPacksField packs={packs} onChange={onChange} programs={preview?.programs} />
      {connectors ? (
        <div>
          <CheckRow checked={connectors.checked} onChange={connectors.onChange} label={t("scheduled.batch_connectors")} />
          <p className={cn("ml-6.5 mt-0.5 text-xs", connectors.checked ? "text-amber-11" : "text-muted-foreground")} data-batch-connectors={connectors.checked}>
            {t(connectors.checked ? "scheduled.batch_connectors_on" : "scheduled.batch_connectors_off")}
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}

export function CheckRow({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <span>{label}</span>
    </label>
  );
}
