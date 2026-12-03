/** @jsxImportSource react */
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/i18n";

import {
  parsePromptVariables,
  type PromptVariableType,
  type SavedPrompt,
  type SavedPromptInput,
} from "./prompt-library";

function promptVariableTypeLabel(type: PromptVariableType) {
  switch (type) {
    case "textarea":
      return t("prompts.variable_type_textarea");
    case "number":
      return t("prompts.variable_type_number");
    case "select":
      return t("prompts.variable_type_select");
    case "boolean":
      return t("prompts.variable_type_boolean");
    case "text":
      return t("prompts.variable_type_text");
  }
}

type PromptEditorDialogProps = {
  open: boolean;
  initial?: Partial<SavedPrompt> | null;
  onOpenChange: (open: boolean) => void;
  onSave: (input: SavedPromptInput) => void;
};

export function PromptEditorDialog({
  open,
  initial,
  onOpenChange,
  onSave,
}: PromptEditorDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [content, setContent] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    setDescription(initial?.description ?? "");
    setTags(initial?.tags?.join(", ") ?? "");
    setContent(initial?.content ?? "");
  }, [initial?.id, open]);

  const variables = parsePromptVariables(content);
  const variableSummary = variables
    .map((variable) => `${variable.name} (${promptVariableTypeLabel(variable.type)})`)
    .join(", ");
  const canSave = name.trim().length > 0 && content.trim().length > 0;

  const submit = () => {
    if (!canSave) return;
    onSave({
      name: name.trim(),
      description: description.trim(),
      tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      content,
      favorite: initial?.favorite,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="lg:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{initial?.id ? t("prompts.edit_title") : t("prompts.create_title")}</DialogTitle>
          <DialogDescription>{t("prompts.editor_desc")}</DialogDescription>
        </DialogHeader>

        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="prompt-name">{t("prompts.name")}</Label>
            <Input
              id="prompt-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("prompts.name_placeholder")}
              maxLength={120}
              autoFocus
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="prompt-description">{t("prompts.description")}</Label>
            <Input
              id="prompt-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("prompts.description_placeholder")}
              maxLength={500}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="prompt-tags">{t("prompts.tags")}</Label>
            <Input
              id="prompt-tags"
              value={tags}
              onChange={(event) => setTags(event.target.value)}
              placeholder={t("prompts.tags_placeholder")}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="prompt-content">{t("prompts.content")}</Label>
            <Textarea
              id="prompt-content"
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder={t("prompts.content_placeholder")}
              className="max-h-72 min-h-52 overflow-y-auto font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              {variables.length > 0
                ? t("prompts.variables_detected", { count: variables.length, names: variableSummary })
                : t("prompts.variables_hint")}
            </p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("prompts.cancel")}
            </Button>
            <Button type="submit" disabled={!canSave}>
              {t("prompts.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
