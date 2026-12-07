/** @jsxImportSource react */
import { useMemo, useState } from "react";
import fuzzysort from "fuzzysort";
import { Bookmark, Plus, Settings, Star } from "lucide-react";

import { formatRelativeTime } from "@/app/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

import { promptSearchText, sortPrompts, type SavedPrompt } from "./prompt-library";

type PromptPickerProps = {
  prompts: SavedPrompt[];
  query: string;
  onQueryChange: (value: string) => void;
  onInsert: (prompt: SavedPrompt) => void;
  onToggleFavorite: (id: string) => void;
  onNew: () => void;
  onSaveDraft?: () => void;
  onManage: () => void;
  hasDraft: boolean;
};

function promptSnippet(prompt: SavedPrompt) {
  const firstLine = prompt.description.trim() || prompt.content.split("\n").find((line) => line.trim()) || "";
  return firstLine.trim().slice(0, 140);
}

function PromptRow(props: {
  prompt: SavedPrompt;
  onInsert: (prompt: SavedPrompt) => void;
  onToggleFavorite: (id: string) => void;
}) {
  const { prompt } = props;
  return (
    <div className="group flex min-w-0 items-start gap-2 rounded-[14px] px-2 py-2 transition-colors hover:bg-gray-2/70">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-start gap-2 text-left"
        onClick={() => props.onInsert(prompt)}
      >
        <Bookmark size={14} className="mt-0.5 shrink-0 text-gray-9" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-gray-11">{prompt.name}</span>
          {promptSnippet(prompt) ? (
            <span className="mt-0.5 block truncate text-[11px] text-gray-10">{promptSnippet(prompt)}</span>
          ) : null}
          {prompt.tags.length > 0 ? (
            <span className="mt-1 flex flex-wrap gap-1">
              {prompt.tags.slice(0, 3).map((tag) => (
                <span key={tag} className="rounded-full bg-gray-3 px-1.5 py-0.5 text-[9px] font-medium text-gray-10">
                  {tag}
                </span>
              ))}
            </span>
          ) : null}
          {prompt.usageCount > 0 || prompt.lastUsedAt !== null ? (
            <span className="mt-1 block text-[10px] text-gray-9">
              {prompt.usageCount > 0 ? t("prompts.usage_count", { count: prompt.usageCount }) : ""}
              {prompt.usageCount > 0 && prompt.lastUsedAt !== null ? " · " : ""}
              {prompt.lastUsedAt !== null
                ? t("prompts.last_used", { time: formatRelativeTime(prompt.lastUsedAt) })
                : ""}
            </span>
          ) : null}
        </span>
      </button>
      <button
        type="button"
        className={cn(
          "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-gray-9 transition-colors hover:bg-gray-3 hover:text-gray-11",
          prompt.favorite && "text-amber-11 hover:text-amber-11",
        )}
        aria-label={prompt.favorite ? t("prompts.unfavorite") : t("prompts.favorite")}
        title={prompt.favorite ? t("prompts.unfavorite") : t("prompts.favorite")}
        onClick={() => props.onToggleFavorite(prompt.id)}
      >
        <Star size={13} fill={prompt.favorite ? "currentColor" : "none"} />
      </button>
    </div>
  );
}

function PromptGroup(props: {
  label: string;
  prompts: SavedPrompt[];
  onInsert: (prompt: SavedPrompt) => void;
  onToggleFavorite: (id: string) => void;
}) {
  if (props.prompts.length === 0) return null;
  return (
    <div className="mb-2">
      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-8">
        {props.label}
      </div>
      <div className="grid gap-0.5">
        {props.prompts.map((prompt) => (
          <PromptRow
            key={prompt.id}
            prompt={prompt}
            onInsert={props.onInsert}
            onToggleFavorite={props.onToggleFavorite}
          />
        ))}
      </div>
    </div>
  );
}

export function PromptPicker(props: PromptPickerProps) {
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const allTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const prompt of props.prompts) {
      for (const tag of prompt.tags) {
        const key = tag.toLowerCase();
        const current = counts.get(key);
        counts.set(key, { label: current?.label ?? tag, count: (current?.count ?? 0) + 1 });
      }
    }
    return Array.from(counts.values()).sort((left, right) =>
      right.count - left.count || left.label.localeCompare(right.label),
    );
  }, [props.prompts]);

  const tagFiltered = useMemo(() => {
    if (selectedTags.length === 0) return props.prompts;
    return props.prompts.filter((prompt) => selectedTags.every((tag) =>
      prompt.tags.some((promptTag) => promptTag.toLowerCase() === tag.toLowerCase()),
    ));
  }, [props.prompts, selectedTags]);

  const searchable = useMemo(
    () => tagFiltered.map((prompt) => ({ prompt, searchText: promptSearchText(prompt) })),
    [tagFiltered],
  );
  const searchResults = useMemo(() => {
    const query = props.query.trim();
    if (!query) return null;
    return fuzzysort
      .go(query, searchable, { keys: ["searchText"], threshold: -10_000 })
      .map((result) => result.obj.prompt);
  }, [props.query, searchable]);

  const ordered = useMemo(() => sortPrompts(tagFiltered), [tagFiltered]);
  const favorites = ordered.filter((prompt) => prompt.favorite);
  const recents = ordered
    .filter((prompt) => !prompt.favorite && prompt.lastUsedAt !== null)
    .slice(0, 5);
  const recentIds = new Set(recents.map((prompt) => prompt.id));
  const rest = ordered.filter((prompt) => !prompt.favorite && !recentIds.has(prompt.id));
  const visible = searchResults ?? ordered;

  const toggleTag = (tag: string) => {
    setSelectedTags((current) => current.some((entry) => entry.toLowerCase() === tag.toLowerCase())
      ? current.filter((entry) => entry.toLowerCase() !== tag.toLowerCase())
      : [...current, tag]);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-1 pb-2">
        <Input
          value={props.query}
          onChange={(event) => props.onQueryChange(event.target.value)}
          placeholder={t("prompts.search_placeholder")}
          aria-label={t("prompts.search_placeholder")}
          className="h-8 text-xs"
          autoFocus
        />
      </div>

      {allTags.length > 0 ? (
        <div
          className="flex shrink-0 flex-wrap gap-1 px-1 pb-2"
          role="group"
          aria-label={t("prompts.filter_by_tag")}
        >
          <button
            type="button"
            aria-pressed={selectedTags.length === 0}
            onClick={() => setSelectedTags([])}
            className={cn(
              "rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors",
              selectedTags.length === 0
                ? "border-foreground bg-foreground text-background"
                : "border-border bg-background text-gray-10 hover:border-foreground/40 hover:text-gray-11",
            )}
          >
            {t("prompts.all_tags")}
          </button>
          {allTags.map((tag) => {
            const selected = selectedTags.some((entry) => entry.toLowerCase() === tag.label.toLowerCase());
            return (
              <button
                key={tag.label}
                type="button"
                aria-pressed={selected}
                title={`${tag.label} (${tag.count})`}
                onClick={() => toggleTag(tag.label)}
                className={cn(
                  "rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                  selected
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-background text-gray-10 hover:border-foreground/40 hover:text-gray-11",
                )}
              >
                {tag.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-gray-10">
            <div className="font-medium text-gray-11">
              {props.prompts.length === 0 ? t("prompts.empty_title") : t("prompts.no_results")}
            </div>
            <div className="mt-1">
              {props.prompts.length === 0 ? t("prompts.empty_desc") : t("prompts.no_results_desc")}
            </div>
          </div>
        ) : searchResults ? (
          <PromptGroup
            label={t("prompts.results")}
            prompts={visible}
            onInsert={props.onInsert}
            onToggleFavorite={props.onToggleFavorite}
          />
        ) : (
          <>
            <PromptGroup
              label={t("prompts.favorites")}
              prompts={favorites}
              onInsert={props.onInsert}
              onToggleFavorite={props.onToggleFavorite}
            />
            <PromptGroup
              label={t("prompts.recents")}
              prompts={recents}
              onInsert={props.onInsert}
              onToggleFavorite={props.onToggleFavorite}
            />
            <PromptGroup
              label={t("prompts.all")}
              prompts={rest}
              onInsert={props.onInsert}
              onToggleFavorite={props.onToggleFavorite}
            />
          </>
        )}
      </div>

      <div className="mt-2 flex shrink-0 flex-wrap items-center gap-1 border-t border-dls-border pt-2">
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[11px]" onClick={props.onNew}>
          <Plus size={12} />
          {t("prompts.new")}
        </Button>
        {props.hasDraft && props.onSaveDraft ? (
          <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[11px]" onClick={props.onSaveDraft}>
            {t("prompts.save_current")}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="ms-auto h-7 gap-1 px-2 text-[11px]"
          onClick={props.onManage}
        >
          <Settings size={12} />
          {t("prompts.manage")}
        </Button>
      </div>
    </div>
  );
}
