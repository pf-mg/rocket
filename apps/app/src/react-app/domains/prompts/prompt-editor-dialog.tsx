/** @jsxImportSource react */
import { useEffect, useState } from "react";

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/i18n";

import {
  findPromptDuplicate,
  parsePromptVariables,
  resolvePromptVariables,
  syncPromptVariables,
  type PromptDuplicateMatch,
  type PromptVariable,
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
  existingPrompts?: SavedPrompt[];
  onOpenChange: (open: boolean) => void;
  onSave: (input: SavedPromptInput) => void;
};

export function PromptEditorDialog({
  open,
  initial,
  existingPrompts = [],
  onOpenChange,
  onSave,
}: PromptEditorDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [content, setContent] = useState("");
  const [variables, setVariables] = useState<PromptVariable[]>([]);
  const [duplicateMatch, setDuplicateMatch] = useState<PromptDuplicateMatch | null>(null);
  const [pendingSave, setPendingSave] = useState<SavedPromptInput | null>(null);
  const [duplicateOpen, setDuplicateOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const initialContent = initial?.content ?? "";
    setName(initial?.name ?? "");
    setDescription(initial?.description ?? "");
    setTags(initial?.tags?.join(", ") ?? "");
    setContent(initialContent);
    setVariables(resolvePromptVariables({
      content: initialContent,
      variables: initial?.variables,
    }));
  }, [initial?.id, open]);

  const variableSummary = variables
    .map((variable) => `${variable.name} (${promptVariableTypeLabel(variable.type)})`)
    .join(", ");
  const canSave = name.trim().length > 0 && content.trim().length > 0;

  const updateVariable = (variableName: string, patch: Partial<PromptVariable>) => {
    setVariables((current) => current.map((variable) => {
      if (variable.name !== variableName) return variable;
      const next = { ...variable, ...patch };
      if (next.type !== "select") next.options = [];
      return next;
    }));
  };

  const syncVariablesFromContent = (nextContent = content) => {
    setVariables((current) => syncPromptVariables(current, parsePromptVariables(nextContent)));
  };

  const commitSave = (input: SavedPromptInput) => {
    onSave(input);
    setDuplicateMatch(null);
    setPendingSave(null);
    setDuplicateOpen(false);
    onOpenChange(false);
  };

  const submit = () => {
    if (!canSave) return;
    const nextVariables = syncPromptVariables(variables, parsePromptVariables(content));
    const nextInput: SavedPromptInput = {
      name: name.trim(),
      description: description.trim(),
      tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      content,
      variables: nextVariables,
      favorite: initial?.favorite,
    };
    const duplicate = findPromptDuplicate(existingPrompts, nextInput, initial?.id);
    if (duplicate) {
      setDuplicateMatch(duplicate);
      setPendingSave(nextInput);
      setDuplicateOpen(true);
      return;
    }
    commitSave(nextInput);
  };

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto lg:max-w-3xl">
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
              onChange={(event) => {
                const nextContent = event.target.value;
                setContent(nextContent);
                setVariables((current) => syncPromptVariables(
                  current,
                  parsePromptVariables(nextContent),
                  false,
                ));
              }}
              onBlur={() => syncVariablesFromContent()}
              placeholder={t("prompts.content_placeholder")}
              className="max-h-72 min-h-52 overflow-y-auto font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              {variables.length > 0
                ? t("prompts.variables_detected", { count: variables.length, names: variableSummary })
                : t("prompts.variables_hint")}
            </p>
          </div>

          {variables.length > 0 ? (
            <div className="grid gap-2 rounded-xl border border-border bg-muted/20 p-3">
              <div className="text-xs font-semibold text-foreground">
                {t("prompts.variables_editor_title")}
              </div>
              {variables.map((variable) => (
                <div key={variable.name} className="grid gap-2 rounded-lg border border-border bg-background p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground">
                      {`{{${variable.name}}}`}
                    </code>
                    <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      {t("prompts.variable_required")}
                      <Switch
                        size="sm"
                        checked={variable.required}
                        onCheckedChange={(checked) => updateVariable(variable.name, { required: checked })}
                      />
                    </label>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="grid gap-1">
                      <Label className="text-[11px] text-muted-foreground">{t("prompts.variable_type")}</Label>
                      <select
                        value={variable.type}
                        onChange={(event) => updateVariable(variable.name, {
                          type: event.target.value as PromptVariableType,
                        })}
                        className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
                      >
                        <option value="text">{t("prompts.variable_type_text")}</option>
                        <option value="textarea">{t("prompts.variable_type_textarea")}</option>
                        <option value="number">{t("prompts.variable_type_number")}</option>
                        <option value="select">{t("prompts.variable_type_select")}</option>
                        <option value="boolean">{t("prompts.variable_type_boolean")}</option>
                      </select>
                    </div>
                    <div className="grid gap-1">
                      <Label className="text-[11px] text-muted-foreground">{t("prompts.variable_label")}</Label>
                      <Input
                        value={variable.label}
                        onChange={(event) => updateVariable(variable.name, { label: event.target.value })}
                        placeholder={variable.name}
                        className="h-9"
                      />
                    </div>
                  </div>

                  {variable.type === "select" ? (
                    <div className="grid gap-1">
                      <Label className="text-[11px] text-muted-foreground">{t("prompts.variable_options")}</Label>
                      <Input
                        value={variable.options.join(" / ")}
                        onChange={(event) => updateVariable(variable.name, {
                          options: event.target.value.split("/").map((option) => option.trim()).filter(Boolean),
                        })}
                        placeholder={t("prompts.variable_options_placeholder")}
                        className="h-9"
                      />
                    </div>
                  ) : null}

                  {variable.type !== "boolean" ? (
                    <div className="grid gap-1">
                      <Label className="text-[11px] text-muted-foreground">{t("prompts.variable_default")}</Label>
                      <Input
                        value={variable.defaultValue}
                        onChange={(event) => updateVariable(variable.name, { defaultValue: event.target.value })}
                        placeholder={t("prompts.variable_default_placeholder")}
                        className="h-9"
                      />
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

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

    <AlertDialog open={duplicateOpen} onOpenChange={setDuplicateOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("prompts.duplicate_title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {duplicateMatch?.field === "name"
              ? t("prompts.duplicate_name", { name: duplicateMatch.prompt.name })
              : t("prompts.duplicate_content", { name: duplicateMatch?.prompt.name ?? "" })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("prompts.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (pendingSave) commitSave(pendingSave);
            }}
          >
            {t("prompts.save_anyway")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
