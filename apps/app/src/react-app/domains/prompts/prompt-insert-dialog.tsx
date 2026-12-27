/** @jsxImportSource react */
import { useEffect, useMemo, useState } from "react";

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
  applyPromptVariables,
  isBatchFileVariable,
  resolvePromptVariables,
  type SavedPrompt,
} from "./prompt-library";

type PromptInsertDialogProps = {
  prompt: SavedPrompt | null;
  onClose: () => void;
  onInsert: (content: string) => void;
  onInsertAndSend?: (content: string) => void;
};

export function PromptInsertDialog({
  prompt,
  onClose,
  onInsert,
  onInsertAndSend,
}: PromptInsertDialogProps) {
  const variables = useMemo(
    () => (prompt ? resolvePromptVariables(prompt) : []),
    [prompt],
  );
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setValues(Object.fromEntries(variables.map((variable) => [variable.name, variable.defaultValue])));
  }, [prompt?.id, variables]);

  const canInsert = Boolean(prompt) && variables.every(
    (variable) => !variable.required || isBatchFileVariable(variable) || values[variable.name]?.trim(),
  );
  // Left empty, the file variable stays in the text for the batch to fill in.
  const filled = Object.fromEntries(Object.entries(values).filter(([name, value]) => value.trim() || !isBatchFileVariable({ name })));
  const preview = prompt ? applyPromptVariables(prompt.content, filled) : "";

  const submit = () => {
    if (!prompt || !canInsert) return;
    onInsert(preview);
    onClose();
  };

  return (
    <Dialog open={Boolean(prompt)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{prompt?.name ?? t("prompts.insert")}</DialogTitle>
          <DialogDescription>{t("prompts.insert_desc")}</DialogDescription>
        </DialogHeader>

        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {variables.map((variable, index) => {
            const id = `prompt-insert-variable-${index}`;
            const value = values[variable.name] ?? "";
            const update = (next: string) => {
              setValues((current) => ({ ...current, [variable.name]: next }));
            };
            const options = variable.type === "boolean"
              ? [t("prompts.boolean_yes"), t("prompts.boolean_no")]
              : variable.options;

            return (
              <div key={variable.name} className="grid gap-1.5">
                <Label htmlFor={id}>
                  {variable.label || variable.name}
                  {variable.required && !isBatchFileVariable(variable) ? <span className="text-destructive">*</span> : null}
                </Label>
                {variable.type === "textarea" ? (
                  <Textarea
                    id={id}
                    value={value}
                    onChange={(event) => update(event.target.value)}
                    className="min-h-24"
                    autoFocus={index === 0}
                  />
                ) : variable.type === "select" || variable.type === "boolean" ? (
                  <select
                    id={id}
                    value={value}
                    onChange={(event) => update(event.target.value)}
                    className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
                    autoFocus={index === 0}
                  >
                    <option value="">{t("prompts.select_placeholder")}</option>
                    {options.map((option) => (
                      <option key={option} value={option}>{option}</option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id={id}
                    type={variable.type === "number" ? "number" : "text"}
                    inputMode={variable.type === "number" ? "numeric" : undefined}
                    value={value}
                    onChange={(event) => update(event.target.value)}
                    autoFocus={index === 0}
                  />
                )}
                {isBatchFileVariable(variable) ? <p className="text-xs text-muted-foreground">{t("prompts.batch_file_hint")}</p> : null}
              </div>
            );
          })}

          <div className="grid gap-1.5">
            <Label>{t("prompts.preview_title")}</Label>
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/30 p-3 font-mono text-xs leading-5 text-foreground">
              {preview}
            </pre>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("prompts.cancel")}
            </Button>
            {onInsertAndSend ? (
              <Button type="button" variant="outline" disabled={!canInsert} onClick={() => {
                if (!canInsert) return;
                onInsertAndSend(preview);
                onClose();
              }}>
                {t("prompts.insert_and_send")}
              </Button>
            ) : null}
            <Button type="submit" disabled={!canInsert}>
              {t("prompts.insert")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
