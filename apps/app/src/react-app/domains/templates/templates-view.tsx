/** @jsxImportSource react */
import { useCallback, useEffect, useState } from "react";
import {
  ChevronLeft,
  CircleAlert,
  Copy,
  FileText,
  Loader2,
  Plus,
  Presentation,
  RefreshCw,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import type { Client } from "@/app/types";
import type { OpenworkServerClient } from "@/app/lib/openwork-server";
import type { TemplateInventoryItem } from "@openwork/document-templates";

import type { LibraryScope } from "../settings/library";
import { ConfirmModal } from "../../design-system/modals/confirm-modal";
import { DuplicateTemplateModal } from "./duplicate-template-modal";
import { TemplateStudioDialog } from "./template-studio-dialog";

export type TemplatesViewProps = {
  workspaceId: string;
  workspaceRoot: string;
  scope: LibraryScope;
  client: OpenworkServerClient | null;
  opencodeClient: Client | null;
  baseUrl: string;
  canWrite: boolean;
  isRemoteWorkspace?: boolean;
  onShowAll?: () => void;
  onChanged?: () => void;
};

type StudioState =
  | { mode: "create" }
  | { mode: "edit"; template: TemplateInventoryItem }
  | null;

function formatUpdatedAt(value: number | null): string {
  if (!value) return "";
  try {
    return new Date(value).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return "";
  }
}

export function TemplatesView(props: TemplatesViewProps) {
  const [items, setItems] = useState<TemplateInventoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [studio, setStudio] = useState<StudioState>(null);
  const [deleteTarget, setDeleteTarget] = useState<TemplateInventoryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [duplicateTarget, setDuplicateTarget] = useState<TemplateInventoryItem | null>(null);

  const refresh = useCallback(async () => {
    if (!props.client || !props.workspaceId) {
      setItems([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await props.client.listTemplates(props.workspaceId, { scope: props.scope });
      setItems(response.items);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("templates.error_load"));
    } finally {
      setLoading(false);
    }
  }, [props.client, props.workspaceId, props.scope]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleDelete = async () => {
    if (!props.client || !deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await props.client.deleteTemplate(props.workspaceId, deleteTarget.slug, { scope: props.scope });
      setDeleteTarget(null);
      await refresh();
      props.onChanged?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("templates.error_save"));
    } finally {
      setDeleting(false);
    }
  };

  const handleDuplicate = async (name: string) => {
    if (!props.client || !duplicateTarget) return;
    const duplicated = await props.client.duplicateTemplate(props.workspaceId, duplicateTarget.slug, {
      scope: props.scope,
      name,
    });
    toast.success(t("templates.duplicate_success", { name: duplicated.item.name }));
    await refresh();
    props.onChanged?.();
  };

  const canCreate = props.canWrite
    && Boolean(props.client)
    && Boolean(props.workspaceId)
    && !(props.scope === "global" && props.isRemoteWorkspace === true);

  return (
    <section className="space-y-5" data-testid="templates-view">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {props.onShowAll ? (
              <Button variant="ghost" size="sm" className="-ml-2 gap-1 px-2 text-dls-secondary" onClick={props.onShowAll}>
                <ChevronLeft size={15} />
                {t("templates.back_to_library")}
              </Button>
            ) : null}
          </div>
          <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-dls-text">{t("templates.title")}</h2>
          <p className="mt-1 max-w-xl text-sm text-dls-secondary">{t("templates.description")}</p>
          <div className="mt-2 inline-flex items-center rounded-full bg-dls-hover px-2.5 py-1 text-[11px] font-medium text-dls-secondary">
            {props.scope === "global" ? t("templates.scope_global") : t("templates.scope_workspace")}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={loading || !props.client}>
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            {t("common.refresh")}
          </Button>
          <Button size="sm" onClick={() => setStudio({ mode: "create" })} disabled={!canCreate}>
            <Plus size={14} />
            {t("templates.new")}
          </Button>
        </div>
      </div>

      {!props.canWrite ? (
        <div className="rounded-xl border border-amber-6 bg-amber-2 px-4 py-3 text-xs text-amber-11">
          {t("templates.read_only")}
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start gap-2 rounded-xl border border-red-6 bg-red-2 px-4 py-3 text-sm text-red-11">
          <CircleAlert size={16} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">{error}</div>
          <Button variant="ghost" size="xs" onClick={() => void refresh()}>
            {t("templates.retry")}
          </Button>
        </div>
      ) : null}

      {loading && items.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-dls-border bg-dls-surface px-4 py-6 text-sm text-dls-secondary">
          <Loader2 size={15} className="animate-spin" />
          {t("templates.loading")}
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-dls-border bg-dls-surface px-6 py-10 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-dls-hover text-dls-secondary">
            <FileText size={18} />
          </div>
          <h3 className="mt-3 text-sm font-semibold text-dls-text">{t("templates.empty_title")}</h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-dls-secondary">{t("templates.empty_description")}</p>
          <Button className="mt-4" size="sm" onClick={() => setStudio({ mode: "create" })} disabled={!canCreate}>
            <Plus size={14} />
            {t("templates.new")}
          </Button>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="space-y-2">
          {items.map((item) => {
            const Icon = item.kind === "presentation" ? Presentation : FileText;
            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                className="group flex w-full items-start gap-3 rounded-xl border border-dls-border bg-dls-surface px-4 py-3 text-left transition-colors hover:bg-dls-hover"
                onClick={() => setStudio({ mode: "edit", template: item })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setStudio({ mode: "edit", template: item });
                  }
                }}
              >
                <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-dls-hover text-dls-secondary group-hover:bg-dls-surface">
                  <Icon size={17} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-dls-text">{item.name}</span>
                    <span className="rounded-full bg-dls-hover px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-dls-secondary">
                      {item.kind === "presentation" ? t("templates.kind_presentation") : t("templates.kind_document")}
                    </span>
                    {item.error ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-3 px-2 py-0.5 text-[10px] font-medium text-red-11">
                        <CircleAlert size={11} />
                        {t("templates.error_load")}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-dls-secondary">
                    {item.error ?? item.description}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-dls-secondary">
                    {item.tags.slice(0, 4).map((tag) => (
                      <span key={tag} className="rounded-full bg-dls-hover px-2 py-0.5">{tag}</span>
                    ))}
                    {item.updatedAt ? <span>{t("templates.updated", { date: formatUpdatedAt(item.updatedAt) })}</span> : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canCreate}
                    onClick={(event) => {
                      event.stopPropagation();
                      setStudio({ mode: "edit", template: item });
                    }}
                  >
                    {t("templates.edit")}
                  </Button>
                  <Tooltip>
                    <TooltipTrigger
                      render={(
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={!canCreate}
                          aria-label={t("templates.duplicate")}
                          onClick={(event) => {
                            event.stopPropagation();
                            setDuplicateTarget(item);
                          }}
                        >
                          <Copy size={15} />
                        </Button>
                      )}
                    />
                    <TooltipContent>{t("templates.duplicate")}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger
                      render={(
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("templates.delete")}
                          disabled={!props.canWrite || deleting}
                          onClick={(event) => {
                            event.stopPropagation();
                            setDeleteTarget(item);
                          }}
                        >
                          <Trash2 size={15} />
                        </Button>
                      )}
                    />
                    <TooltipContent>{t("templates.delete")}</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {studio ? (
        <TemplateStudioDialog
          open={true}
          mode={studio.mode}
          template={studio.mode === "edit" ? studio.template : null}
          workspaceId={props.workspaceId}
          workspaceRoot={props.workspaceRoot}
          scope={props.scope}
          client={props.client}
          opencodeClient={props.opencodeClient}
          baseUrl={props.baseUrl}
          canWrite={canCreate}
          onClose={() => setStudio(null)}
          onApplied={() => {
            setStudio(null);
            void refresh();
            props.onChanged?.();
          }}
        />
      ) : null}

      <DuplicateTemplateModal
        open={Boolean(duplicateTarget)}
        sourceName={duplicateTarget?.name ?? ""}
        onClose={() => setDuplicateTarget(null)}
        onDuplicate={handleDuplicate}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={t("templates.delete_title")}
        message={t("templates.delete_message", { name: deleteTarget?.name ?? "" })}
        confirmLabel={deleting ? t("templates.saving") : t("templates.delete_confirm")}
        cancelLabel={t("common.cancel")}
        variant="danger"
        onConfirm={() => void handleDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </section>
  );
}
