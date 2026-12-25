/** @jsxImportSource react */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { t } from "@/i18n";
import { parseWorkbook, serializeWorkbook, type SpreadsheetRows, type SpreadsheetSheet } from "./artifact-spreadsheet-model";
import { cn } from "@/lib/utils";
import type { Data } from "./open-target";
import { sameSheets, useSpreadsheetDrafts } from "./spreadsheet-drafts";

type ArtifactSpreadsheetEditorProps = {
  className?: string;
  name: string;
  content: Data;
  saving?: boolean;
  /** Identifies the file whose unsaved edits outlive this editor. */
  draftKey: string;
  onSave: (payload: Data) => void | Promise<void>;
};

function normalizeShape(rows: SpreadsheetRows): SpreadsheetRows {
  const width = Math.max(1, ...rows.map((row) => row.length));

  return rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ""));
}

const NO_SHEETS: SpreadsheetSheet[] = [];

interface UseSpreadsheetProps {
  name: string;
  content: Data;
  draftKey: string;
  onSave: (payload: Data) => void | Promise<void>;
}

const contentIds = new WeakMap<Data, number>();
let nextContentId = 1;

/** Binary data hashes to the same query key for every file, so give each load its own id. */
function contentId(content: Data) {
  const known = contentIds.get(content);
  if (known) return known;
  contentIds.set(content, nextContentId);
  return nextContentId++;
}

function useSpreadsheet({ name, content, draftKey, onSave }: UseSpreadsheetProps) {
  const { data, error, isLoading } = useQuery({
    queryKey: ["artifact-spreadsheet", draftKey, contentId(content)] as const,
    queryFn: async () => {
      const workbook = await parseWorkbook({ name, content });
      return { ...workbook, sheets: workbook.sheets.map((sheet) => ({ ...sheet, rows: normalizeShape(sheet.rows) })) };
    },
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  const draft = useSpreadsheetDrafts((state) => state.drafts[draftKey]);
  const [selected, setSelected] = useState(0);
  const sheets = draft?.sheets ?? data?.sheets ?? NO_SHEETS;
  const isDirty = Boolean(draft);
  const changedOnDisk = Boolean(draft && data && !sameSheets(draft.base, data.sheets));
  const active = Math.min(selected, Math.max(0, sheets.length - 1));
  const activeSheet = sheets[active] ?? null;
  // Saving rewrites the file from these sheets, so all of them must be here.
  const blocked = data && data.omittedSheets > 0
    ? t("sheet.omitted_sheets")
    : sheets.find((sheet) => sheet.error)?.error ?? null;

  const { mutate: save, isPending: isSaving } = useMutation({
    mutationFn: async () => {
      const serialized = await serializeWorkbook(name, sheets);

      await onSave(serialized);
    },
    onSuccess: () => {
      const { drafts, setDraft, discardDrafts } = useSpreadsheetDrafts.getState();
      const current = drafts[draftKey];
      if (!current) return;
      // Keep what was typed while the save was running.
      if (current.sheets === sheets) discardDrafts([draftKey]);
      else setDraft(draftKey, { sheets: current.sheets, base: sheets });
    },
    onError: (cause) => {
      toast.error(cause instanceof Error ? cause.message : t("panel.save_failed"));
    },
  });

  const updateRows = (change: (rows: SpreadsheetRows) => SpreadsheetRows) => {
    if (!data) return;
    const { drafts, setDraft, discardDrafts } = useSpreadsheetDrafts.getState();
    const current = drafts[draftKey];
    const next = (current?.sheets ?? data.sheets).map((sheet, index) => (index === active ? { ...sheet, rows: change(sheet.rows) } : sheet));
    if (sameSheets(next, data.sheets)) discardDrafts([draftKey]);
    else setDraft(draftKey, { sheets: next, base: current?.base ?? data.sheets });
  };

  const updateCell = (rowIndex: number, columnIndex: number, value: string) => updateRows((current) =>
    current.map((row, index) => (index === rowIndex ? row.map((cell, column) => (column === columnIndex ? value : cell)) : row)));
  const addRow = () => updateRows((current) => [...current, Array.from({ length: Math.max(1, current[0]?.length ?? 1) }, () => "")]);
  const addColumn = () => updateRows((current) => current.map((row) => [...row, ""]));
  const discard = () => useSpreadsheetDrafts.getState().discardDrafts([draftKey]);

  return { sheets, active, activeSheet, setSelected, blocked, error, isLoading, updateCell, addRow, addColumn, discard, isDirty, changedOnDisk, save, isSaving };
}

export function ArtifactSpreadsheetEditor(props: ArtifactSpreadsheetEditorProps) {
  const { sheets, active, activeSheet, setSelected, blocked, error, isLoading, updateCell, addRow, addColumn, discard, isDirty, changedOnDisk, save, isSaving } = useSpreadsheet(props);
  const saving = props.saving || isSaving;
  const isWorkbook = /\.xlsx$/i.test(props.name);
  const notice = blocked ?? (changedOnDisk ? t("sheet.changed_on_disk") : isWorkbook && isDirty ? t("sheet.values_only") : null);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        {error instanceof Error ? error.message : t("sheet.parse_failed")}
      </div>
    );
  }

  return (
    <div className={cn("flex h-full min-h-0 flex-col", props.className)}>
      <div className="flex shrink-0 items-center gap-2 px-3 py-2 border-b border-border">
        <Button variant="ghost" size="xs" onClick={addRow} disabled={!!blocked}><Plus className="size-3" /> {t("sheet.add_row")}</Button>
        <Button variant="ghost" size="xs" onClick={addColumn} disabled={!!blocked}><Plus className="size-3" /> {t("sheet.add_column")}</Button>
        <div className="min-w-0 flex-1" />
        <Button variant="ghost" size="xs" onClick={discard} disabled={!isDirty || saving}>{t("sheet.discard")}</Button>
        <Button variant="default" size="xs" onClick={() => save()} disabled={!isDirty || saving}>{saving ? t("sheet.saving") : t("common.save")}</Button>
      </div>
      {notice ? <div role="status" className="shrink-0 border-b border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">{notice}</div> : null}
      <div className="min-h-0 flex-1 overflow-auto">
        {activeSheet?.error ? <div className="p-4 text-sm text-muted-foreground">{activeSheet.error}</div> : null}
        <table className="w-full border-collapse text-xs">
          <tbody>
            {(activeSheet?.error ? [] : activeSheet?.rows ?? []).map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, columnIndex) => (
                  <td key={columnIndex} className="border-b not-first:border-l border-border p-0 align-top">
                    <input
                      className="h-8 w-full min-w-[120px] bg-transparent px-2 text-foreground outline-none focus:bg-muted/50"
                      value={cell}
                      readOnly={!!blocked}
                      onChange={(event) => updateCell(rowIndex, columnIndex, event.target.value)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheets.length > 1 ? (
        <div role="tablist" aria-label={t("sheet.sheets")} className="flex shrink-0 gap-1 overflow-x-auto border-t border-border px-2 py-1">
          {sheets.map((sheet, index) => (
            <Button
              key={index}
              role="tab"
              aria-selected={index === active}
              variant={index === active ? "secondary" : "ghost"}
              size="xs"
              className="shrink-0"
              onClick={() => setSelected(index)}
            >
              {sheet.hidden ? t("sheet.hidden_sheet", { name: sheet.name }) : sheet.name}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
