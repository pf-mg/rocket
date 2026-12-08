/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { Copy, Loader2 } from "lucide-react";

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
import { t } from "@/i18n";

import { TextInput } from "../../design-system/text-input";

export type DuplicateTemplateModalProps = {
  open: boolean;
  sourceName: string;
  onClose: () => void;
  onDuplicate: (name: string) => Promise<void>;
};

export function DuplicateTemplateModal(props: DuplicateTemplateModalProps) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!props.open) return;
    setName(`${props.sourceName} (cópia)`);
    setError(null);
    setSubmitting(false);
  }, [props.open, props.sourceName]);

  const busy = submitting;
  const trimmed = name.trim();

  const handleClose = () => {
    if (busy) return;
    props.onClose();
  };

  const handleSubmit = async () => {
    if (busy) return;
    if (!trimmed) {
      setError(t("templates.duplicate_name_required"));
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await props.onDuplicate(trimmed);
      props.onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("templates.error_save"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogContent className="lg:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Copy size={16} className="text-dls-secondary" />
            {t("templates.duplicate_title")}
          </DialogTitle>
          <DialogDescription>{t("templates.duplicate_description")}</DialogDescription>
        </DialogHeader>

        <TextInput
          label={t("templates.duplicate_name_label")}
          value={name}
          autoFocus
          maxLength={80}
          disabled={busy}
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void handleSubmit();
            }
          }}
        />

        <p className="text-xs text-dls-secondary">{t("templates.duplicate_hint")}</p>

        {error ? (
          <div className="rounded-2xl border border-red-6 bg-red-2 px-4 py-3 text-sm text-red-11">
            {error}
          </div>
        ) : null}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />} disabled={busy}>
            {t("common.cancel")}
          </DialogClose>
          <Button disabled={busy || !trimmed} onClick={() => void handleSubmit()}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} />}
            {t("templates.duplicate_confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
