/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { FileArchive, FolderOpen, Loader2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { t } from "@/i18n";
import { pickDirectory, pickFile } from "@/app/lib/desktop";
import { TextInput } from "@/react-app/design-system/text-input";
import { cn } from "@/lib/utils";

type SkillSourceKind = "folder" | "archive";

export type ImportSkillModalProps = {
  open: boolean;
  existingNames: string[];
  onClose: () => void;
  onImport: (input: {
    sourceKind: SkillSourceKind;
    sourcePath: string;
    name: string;
  }) => Promise<{ ok: boolean; message: string }>;
};

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function basename(value: string): string {
  return value.split(/[\\/]/).filter(Boolean).pop() ?? "";
}

function slugifySkillName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
}

export function ImportSkillModal(props: ImportSkillModalProps) {
  const [sourceKind, setSourceKind] = useState<SkillSourceKind>("folder");
  const [sourcePath, setSourcePath] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!props.open) return;
    setSourceKind("folder");
    setSourcePath("");
    setName("");
    setError(null);
    setPicking(false);
    setSubmitting(false);
  }, [props.open]);

  const trimmedName = name.trim();
  const nameInvalid = Boolean(trimmedName) && (!SKILL_NAME_RE.test(trimmedName) || trimmedName.length > 64);
  const nameConflict = Boolean(trimmedName) && props.existingNames.some(
    (existing) => existing.toLowerCase() === trimmedName.toLowerCase(),
  );

  const handlePick = async () => {
    if (picking || submitting) return;
    setPicking(true);
    setError(null);
    try {
      if (sourceKind === "folder") {
        const selection = await pickDirectory({ title: t("skills.select_skill_folder") });
        const selected = typeof selection === "string"
          ? selection
          : Array.isArray(selection)
            ? selection[0] ?? null
            : null;
        if (!selected) return;
        setSourcePath(selected);
        setName((current) => current.trim() || slugifySkillName(basename(selected)));
        return;
      }
      const selection = await pickFile({
        title: t("skills.select_skill_archive"),
        filters: [{ name: t("skills.import_archive_filter"), extensions: ["zip"] }],
      });
      const selected = typeof selection === "string"
        ? selection
        : Array.isArray(selection)
          ? selection[0] ?? null
          : null;
      if (!selected) return;
      setSourcePath(selected);
      setName((current) => current.trim() || slugifySkillName(basename(selected).replace(/\.zip$/i, "")));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("skills.import_failed").replace("{status}", ""));
    } finally {
      setPicking(false);
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    if (!sourcePath.trim()) {
      setError(t("skills.import_source_required"));
      return;
    }
    if (!trimmedName) {
      setError(t("skills.import_name_required"));
      return;
    }
    if (!SKILL_NAME_RE.test(trimmedName) || trimmedName.length > 64) {
      setError(t("skills.import_name_invalid"));
      return;
    }
    if (nameConflict) {
      setError(t("skills.import_name_conflict"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await props.onImport({
        sourceKind,
        sourcePath: sourcePath.trim(),
        name: trimmedName,
      });
      if (!result.ok) {
        setError(result.message || t("skills.import_failed").replace("{status}", ""));
        return;
      }
      toast.success(t("skills.import_success", { name: trimmedName }));
      props.onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("skills.import_failed").replace("{status}", ""));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedLabel = sourcePath ? basename(sourcePath) : null;
  const busy = picking || submitting;

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose();
      }}
    >
      <DialogContent className="flex max-h-[90vh] min-h-0 w-full max-w-lg flex-col overflow-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload size={16} className="text-dls-secondary" />
            {t("skills.import_local_skill")}
          </DialogTitle>
          <DialogDescription>{t("skills.import_source_hint")}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          <div>
            <div className="mb-1 text-xs font-medium text-dls-secondary">
              {t("skills.import_source_type")}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={sourceKind === "folder"}
                disabled={busy}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                  sourceKind === "folder"
                    ? "bg-dls-active text-dls-text"
                    : "text-dls-secondary hover:bg-dls-hover hover:text-dls-text",
                )}
                onClick={() => {
                  if (busy) return;
                  setSourceKind("folder");
                  setSourcePath("");
                  setName("");
                  setError(null);
                }}
              >
                {t("skills.import_source_folder")}
              </button>
              <button
                type="button"
                aria-pressed={sourceKind === "archive"}
                disabled={busy}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                  sourceKind === "archive"
                    ? "bg-dls-active text-dls-text"
                    : "text-dls-secondary hover:bg-dls-hover hover:text-dls-text",
                )}
                onClick={() => {
                  if (busy) return;
                  setSourceKind("archive");
                  setSourcePath("");
                  setName("");
                  setError(null);
                }}
              >
                {t("skills.import_source_archive")}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => void handlePick()}>
              {picking ? (
                <Loader2 size={14} className="animate-spin" />
              ) : sourceKind === "folder" ? (
                <FolderOpen size={14} />
              ) : (
                <FileArchive size={14} />
              )}
              {sourceKind === "folder"
                ? t("skills.import_pick_folder")
                : t("skills.import_pick_archive")}
            </Button>
            <div className="min-w-0 truncate text-xs text-dls-secondary">
              {selectedLabel ?? t("skills.import_source_none")}
            </div>
          </div>

          <TextInput
            label={t("skills.import_name_label")}
            hint={t("skills.import_name_hint")}
            maxLength={64}
            value={name}
            disabled={busy}
            onChange={(event) => {
              setName(event.currentTarget.value);
              setError(null);
            }}
          />
          {nameConflict ? (
            <div className="text-xs text-red-11">{t("skills.import_name_conflict")}</div>
          ) : nameInvalid ? (
            <div className="text-xs text-red-11">{t("skills.import_name_invalid")}</div>
          ) : null}

          {error ? (
            <div className="rounded-xl border border-red-6 bg-red-2 px-4 py-3 text-sm text-red-11">
              {error}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />} disabled={busy}>
            {t("common.cancel")}
          </DialogClose>
          <Button
            type="button"
            disabled={busy || !sourcePath.trim() || !trimmedName || nameInvalid || nameConflict}
            onClick={() => void handleSubmit()}
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            {submitting ? t("skills.importing") : t("skills.import")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
