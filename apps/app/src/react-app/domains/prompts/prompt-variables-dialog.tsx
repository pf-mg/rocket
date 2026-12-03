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
import { t } from "@/i18n";

import {
  applyPromptVariables,
  extractPromptVariables,
  type SavedPrompt,
} from "./prompt-library";

type PromptVariablesDialogProps = {
  prompt: SavedPrompt | null;
  onClose: () => void;
  onInsert: (content: string) => void;
};

export function PromptVariablesDialog({
  prompt,
  onClose,
  onInsert,
}: PromptVariablesDialogProps) {
  const variables = useMemo(
    () => (prompt ? extractPromptVariables(prompt.content) : []),
    [prompt],
  );
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setValues({});
  }, [prompt?.id]);

  const canInsert = Boolean(prompt) && variables.every((variable) => values[variable]?.trim());

  return (
    <Dialog open={Boolean(prompt)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{prompt?.name ?? t("prompts.variables_title")}</DialogTitle>
          <DialogDescription>{t("prompts.variables_desc")}</DialogDescription>
        </DialogHeader>

        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!prompt || !canInsert) return;
            onInsert(applyPromptVariables(prompt.content, values));
            onClose();
          }}
        >
          {variables.map((variable) => (
            <div key={variable} className="grid gap-1.5">
              <Label htmlFor={`prompt-variable-${variable}`}>{variable}</Label>
              <Input
                id={`prompt-variable-${variable}`}
                value={values[variable] ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  setValues((current) => ({ ...current, [variable]: value }));
                }}
                autoFocus={variable === variables[0]}
              />
            </div>
          ))}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("prompts.cancel")}
            </Button>
            <Button type="submit" disabled={!canInsert}>
              {t("prompts.insert")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
