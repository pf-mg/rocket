/** @jsxImportSource react */
import { useMemo, useRef, useState } from "react";
import fuzzysort from "fuzzysort";
import { Copy, Download, Pencil, Plus, Star, Trash2, Upload } from "lucide-react";

import { formatRelativeTime } from "@/app/utils";
import { saveTextFile } from "@/app/lib/save-text-file";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { t } from "@/i18n";
import { PromptEditorDialog } from "@/react-app/domains/prompts/prompt-editor-dialog";
import {
  promptSearchText,
  sortPrompts,
  type SavedPrompt,
  type SavedPromptInput,
} from "@/react-app/domains/prompts/prompt-library";
import { usePromptLibraryStore } from "@/react-app/domains/prompts/prompt-library-store";
import {
  LayoutSection,
  LayoutSectionContent,
  LayoutSectionDescription,
  LayoutSectionHeader,
  LayoutSectionTitle,
  LayoutStack,
} from "../settings-layout";

function promptSnippet(prompt: SavedPrompt) {
  return (prompt.description.trim() || prompt.content.split("\n").find((line) => line.trim()) || "")
    .trim()
    .slice(0, 220);
}

export function PromptsLibraryView() {
  const prompts = usePromptLibraryStore((state) => state.prompts);
  const createPrompt = usePromptLibraryStore((state) => state.createPrompt);
  const updatePrompt = usePromptLibraryStore((state) => state.updatePrompt);
  const deletePrompt = usePromptLibraryStore((state) => state.deletePrompt);
  const duplicatePrompt = usePromptLibraryStore((state) => state.duplicatePrompt);
  const toggleFavorite = usePromptLibraryStore((state) => state.toggleFavorite);
  const importPrompts = usePromptLibraryStore((state) => state.importPrompts);
  const exportPrompts = usePromptLibraryStore((state) => state.exportPrompts);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPrompt, setEditingPrompt] = useState<SavedPrompt | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const searchable = useMemo(
    () => prompts.map((prompt) => ({ prompt, searchText: promptSearchText(prompt) })),
    [prompts],
  );
  const visiblePrompts = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return sortPrompts(prompts);
    return fuzzysort
      .go(trimmed, searchable, { keys: ["searchText"], threshold: -10_000 })
      .map((result) => result.obj.prompt);
  }, [prompts, query, searchable]);

  const openNewPrompt = () => {
    setEditingPrompt(null);
    setEditorOpen(true);
  };

  const openEditPrompt = (prompt: SavedPrompt) => {
    setEditingPrompt(prompt);
    setEditorOpen(true);
  };

  const savePrompt = (input: SavedPromptInput) => {
    if (editingPrompt) {
      updatePrompt(editingPrompt.id, input);
      toast.success(t("prompts.updated"));
    } else {
      createPrompt(input);
      toast.success(t("prompts.saved"));
    }
  };

  const confirmDelete = (prompt: SavedPrompt) => {
    if (!window.confirm(t("prompts.delete_confirm", { name: prompt.name }))) return;
    deletePrompt(prompt.id);
    toast.success(t("prompts.deleted"));
  };

  const duplicate = (prompt: SavedPrompt) => {
    if (duplicatePrompt(prompt.id)) toast.success(t("prompts.duplicated"));
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    try {
      const result = importPrompts(await file.text());
      toast.success(t("prompts.imported", { count: result.imported }));
    } catch {
      toast.error(t("prompts.import_failed"));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const saved = await saveTextFile({
        filename: "rocket-prompts.json",
        content: exportPrompts(),
        mimeType: "application/json;charset=utf-8",
        title: t("prompts.export"),
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (saved) toast.success(t("prompts.exported"));
    } catch {
      toast.error(t("prompts.export_failed"));
    } finally {
      setExporting(false);
    }
  };

  return (
    <LayoutStack>
      <LayoutSection>
        <LayoutSectionHeader>
          <LayoutSectionTitle>{t("prompts.library_title")}</LayoutSectionTitle>
          <LayoutSectionDescription>{t("prompts.library_desc")}</LayoutSectionDescription>
        </LayoutSectionHeader>

        <LayoutSectionContent>
          <div className="flex flex-wrap items-center gap-2" data-tour="prompts-io">
            <Button type="button" size="sm" data-tour="prompts-new" onClick={openNewPrompt}>
              <Plus />
              {t("prompts.new")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload />
              {t("prompts.import")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exporting || prompts.length === 0}
              onClick={() => void handleExport()}
            >
              <Download />
              {t("prompts.export")}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => void handleImport(event.target.files?.[0])}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Input
              value={query}
              data-tour="prompts-search"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("prompts.search_placeholder")}
              aria-label={t("prompts.search_placeholder")}
              className="max-w-sm"
            />
            <span className="text-xs text-muted-foreground">
              {t("prompts.count", { count: visiblePrompts.length })}
            </span>
          </div>

          {visiblePrompts.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-border p-8 text-center">
              <div className="text-sm font-medium text-foreground">
                {prompts.length === 0 ? t("prompts.empty_title") : t("prompts.no_results")}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {prompts.length === 0 ? t("prompts.empty_desc") : t("prompts.no_results_desc")}
              </div>
              {prompts.length === 0 ? (
                <Button type="button" size="sm" className="mt-4" onClick={openNewPrompt}>
                  <Plus />
                  {t("prompts.new")}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="mt-4 grid gap-3">
              {visiblePrompts.map((prompt) => (
                <div key={prompt.id} className="rounded-2xl border border-border bg-background p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">{prompt.name}</span>
                        {prompt.favorite ? <Star size={13} className="shrink-0 text-amber-11" fill="currentColor" /> : null}
                      </div>
                      {prompt.description ? (
                        <div className="mt-1 text-xs text-muted-foreground">{prompt.description}</div>
                      ) : null}
                      {prompt.tags.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {prompt.tags.map((tag) => (
                            <span key={tag} className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {prompt.usageCount > 0 || prompt.lastUsedAt !== null ? (
                        <div className="mt-1 text-[10px] text-muted-foreground">
                          {prompt.usageCount > 0 ? t("prompts.usage_count", { count: prompt.usageCount }) : ""}
                          {prompt.usageCount > 0 && prompt.lastUsedAt !== null ? " · " : ""}
                          {prompt.lastUsedAt !== null
                            ? t("prompts.last_used", { time: formatRelativeTime(prompt.lastUsedAt) })
                            : ""}
                        </div>
                      ) : null}
                      <div className="mt-2 line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">
                        {promptSnippet(prompt)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={prompt.favorite ? t("prompts.unfavorite") : t("prompts.favorite")}
                        title={prompt.favorite ? t("prompts.unfavorite") : t("prompts.favorite")}
                        onClick={() => toggleFavorite(prompt.id)}
                      >
                        <Star fill={prompt.favorite ? "currentColor" : "none"} />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("prompts.edit_title")}
                        title={t("prompts.edit_title")}
                        onClick={() => openEditPrompt(prompt)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("prompts.duplicate")}
                        title={t("prompts.duplicate")}
                        onClick={() => duplicate(prompt)}
                      >
                        <Copy />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("prompts.delete")}
                        title={t("prompts.delete")}
                        onClick={() => confirmDelete(prompt)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </LayoutSectionContent>
      </LayoutSection>

      <PromptEditorDialog
        open={editorOpen}
        initial={editingPrompt}
        existingPrompts={prompts}
        onOpenChange={setEditorOpen}
        onSave={savePrompt}
      />
    </LayoutStack>
  );
}
