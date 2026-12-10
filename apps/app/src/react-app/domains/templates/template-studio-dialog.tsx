/** @jsxImportSource react */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  FileText,
  Highlighter,
  Loader2,
  Paperclip,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/sonner";
import { t } from "@/i18n";
import type { Client, ModelBehaviorOption, ModelRef } from "@/app/types";
import { OpenworkServerError } from "@/app/lib/openwork-server";
import type {
  OpenworkServerClient,
  OpenworkTemplateStudioEvent,
} from "@/app/lib/openwork-server";
import type {
  TemplateDraft,
  TemplateDraftModel,
  TemplateInventoryItem,
  TemplateScope,
  TemplateValidationIssue,
} from "@openwork/document-templates";

const SUPPORT_FILE_ACCEPT = ".pdf,.docx,.pptx,.html,.htm,.md,.markdown,.txt,.png,.jpg,.jpeg,.webp,.svg";

import { TextInput } from "../../design-system/text-input";
import { ConfirmModal } from "../../design-system/modals/confirm-modal";
import { ModelPickerModal } from "../session/modals/model-picker-modal";
import { useModelPicker } from "../session/modals/use-model-picker";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

type PreviewState = {
  html: string;
  pages: number;
  warnings: TemplateValidationIssue[];
  revision: string;
};

type ActivityStep = {
  id: string;
  label: string;
  status: string;
};

export type TemplateStudioDialogProps = {
  open: boolean;
  mode: "create" | "edit";
  template: TemplateInventoryItem | null;
  workspaceId: string;
  workspaceRoot: string;
  scope: TemplateScope;
  client: OpenworkServerClient | null;
  opencodeClient: Client | null;
  baseUrl: string;
  canWrite: boolean;
  onClose: () => void;
  onApplied: () => void;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : t("templates.error_chat");
}

function previewErrorMessage(error: unknown): string {
  if (
    error instanceof OpenworkServerError
    && (error.code === "template_draft_not_ready" || error.code === "invalid_template_draft")
  ) {
    return t("templates.preview_not_ready");
  }
  return errorMessage(error);
}

function modelLabel(model: TemplateDraftModel | null): string {
  return model ? `${model.providerID} · ${model.modelID}` : t("templates.model_choose");
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function ModelVariantSelect(props: {
  options: ModelBehaviorOption[];
  title?: string;
  value: string;
  onChange: (value: string | null) => void;
}) {
  if (props.options.length === 0) return null;
  return (
    <select
      aria-label={props.title ?? t("settings.provider_default_label")}
      className="h-8 rounded-lg border border-dls-border bg-dls-surface px-2 text-xs text-dls-text"
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value || null)}
    >
      <option value="">{t("settings.provider_default_label")}</option>
      {props.options.map((option) => (
        <option key={option.value ?? option.label} value={option.value ?? ""}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function ChatMessageRow({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[92%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-6 ${
          isUser
            ? "bg-foreground text-background"
            : "border border-dls-border bg-dls-surface text-dls-text"
        }`}
      >
        {message.text}
      </div>
    </div>
  );
}

export function TemplateStudioDialog(props: TemplateStudioDialogProps) {
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [showFields, setShowFields] = useState(true);
  const [variant, setVariant] = useState("default");
  const [zoom, setZoom] = useState(75);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState("");
  const [streamingText, setStreamingText] = useState("");
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [steps, setSteps] = useState<ActivityStep[]>([]);
  const [filesOpen, setFilesOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [model, setModel] = useState<TemplateDraftModel | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [createName, setCreateName] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createInstructions, setCreateInstructions] = useState("");
  const [createSupportFiles, setCreateSupportFiles] = useState<File[]>([]);
  const [uploadingSupport, setUploadingSupport] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const streamingRef = useRef("");
  const lastOpenKeyRef = useRef("");
  const createSupportInputRef = useRef<HTMLInputElement | null>(null);
  const editSupportInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const modelPicker = useModelPicker({
    client: props.opencodeClient,
    baseUrl: props.baseUrl,
    workspaceRoot: props.workspaceRoot,
  });

  const resetState = useCallback(() => {
    setDraft(null);
    setLoading(false);
    setCreating(false);
    setSaving(false);
    setUndoing(false);
    setError(null);
    setStreamError(null);
    setPreviewError(null);
    setPreview(null);
    setVariant("default");
    setMessages([]);
    setPrompt("");
    setStreamingText("");
    streamingRef.current = "";
    setBusy(false);
    setFilesOpen(false);
    setSelectedFile(null);
    setDiscardOpen(false);
    setCreateName("");
    setCreateDescription("");
    setCreateInstructions("");
    setCreateSupportFiles([]);
    setName("");
    setDescription("");
  }, []);

  const refreshPreview = useCallback(async (
    target: TemplateDraft | null,
    nextVariant = variant,
    nextShowFields = showFields,
  ) => {
    if (!target || !props.client) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const result = await props.client.previewTemplateDraft(props.workspaceId, target.draft.id, {
        scope: props.scope,
        variant: nextVariant === "default" ? undefined : nextVariant,
        highlightSlots: nextShowFields,
      });
      setPreview(result);
    } catch (caught) {
      setPreviewError(previewErrorMessage(caught));
    } finally {
      setPreviewLoading(false);
    }
  }, [props.client, props.workspaceId, props.scope, showFields, variant]);

  const refreshDraft = useCallback(async (draftId: string) => {
    if (!props.client) return null;
    const next = await props.client.getTemplateDraft(props.workspaceId, draftId, { scope: props.scope });
    setDraft(next);
    setName((current) => current || next.manifest?.name || "");
    setDescription((current) => current || next.manifest?.description || "");
    return next;
  }, [props.client, props.workspaceId, props.scope]);

  const openEdit = useCallback(async (template: TemplateInventoryItem) => {
    if (!props.client) return;
    setLoading(true);
    setError(null);
    try {
      const created = await props.client.createTemplateDraft(props.workspaceId, {
        scope: props.scope,
        baseSlug: template.slug,
      });
      setDraft(created);
      setName(created.manifest?.name ?? template.name);
      setDescription(created.manifest?.description ?? template.description);
      setModel(created.draft.model);
      await refreshPreview(created);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.client, props.workspaceId, props.scope, refreshPreview]);

  useEffect(() => {
    if (!props.open) {
      lastOpenKeyRef.current = "";
      return;
    }
    const key = `${props.mode}:${props.template?.slug ?? "new"}:${props.workspaceId}:${props.scope}`;
    if (lastOpenKeyRef.current === key) return;
    lastOpenKeyRef.current = key;
    resetState();
    if (props.mode === "edit" && props.template) {
      void openEdit(props.template);
    }
  }, [props.open, props.mode, props.template?.slug, props.workspaceId, props.scope, resetState, openEdit]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages, streamingText, activity]);

  useEffect(() => {
    if (!busy) {
      setElapsedMs(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => setElapsedMs(Date.now() - startedAt), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const handleCreate = async () => {
    if (!props.client || creating) return;
    if (!model) {
      setError(t("templates.model_required"));
      modelPicker.setOpen(true);
      return;
    }
    const trimmed = createName.trim();
    if (!trimmed) {
      setError(t("templates.name_required"));
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const created = await props.client.createTemplateDraft(props.workspaceId, {
        scope: props.scope,
        name: trimmed,
        description: createDescription.trim(),
      });
      setDraft(created);
      setName(created.manifest?.name ?? trimmed);
      setDescription(created.manifest?.description ?? createDescription.trim());
      await refreshPreview(created);

      let next = created;
      if (createSupportFiles.length > 0) {
        setUploadingSupport(true);
        try {
          for (const file of createSupportFiles) {
            await props.client.uploadTemplateDraftFile(props.workspaceId, created.draft.id, file, {
              scope: props.scope,
              kind: "example",
            });
          }
          next = await props.client.getTemplateDraft(props.workspaceId, created.draft.id, { scope: props.scope });
          setDraft(next);
        } finally {
          setUploadingSupport(false);
        }
      }
      const instruction = createInstructions.trim();
      if (instruction) {
        await sendMessage(instruction, next);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setCreating(false);
    }
  };

  const sendMessage = async (text: string, target: TemplateDraft | null = draft) => {
    if (!target || !props.client || busy || abortRef.current) return;
    if (!model) {
      setStreamError(t("templates.model_required"));
      modelPicker.setOpen(true);
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;
    setPrompt("");
    setStreamError(null);
    setActivity(null);
    setSteps([]);
    setMessages((current) => [...current, { id: `user-${Date.now()}`, role: "user", text: trimmed }]);
    setBusy(true);
    setStreamingText("");
    streamingRef.current = "";
    const controller = new AbortController();
    abortRef.current = controller;
    let finalText = "";
    try {
      await props.client.streamTemplateStudioChat(
        props.workspaceId,
        target.draft.id,
        { scope: props.scope, message: trimmed, model },
        (event: OpenworkTemplateStudioEvent) => {
          if (event.event === "activity") {
            const data = event.data as { id?: string; label?: string; status?: string };
            if (data.id && data.label) {
              setActivity(data.status === "running" || data.status === "pending" ? data.label : null);
              setSteps((current) => {
                const next = current.slice();
                const index = next.findIndex((step) => step.id === data.id);
                const step = { id: data.id!, label: data.label!, status: data.status ?? "unknown" };
                if (index >= 0) next[index] = step;
                else next.push(step);
                return next.slice(-8);
              });
            }
            return;
          }
          if (event.event === "tools") {
            const data = event.data as { tools?: Array<{ id?: string; name?: string; label?: string; status?: string }> };
            const active = (data.tools ?? []).find((tool) => tool.status === "running" || tool.status === "pending");
            setActivity(active?.label ?? active?.name ?? null);
            if ((data.tools ?? []).length > 0) {
              setSteps((current) => current.map((step) =>
                step.id === "reasoning" && step.status !== "completed"
                  ? { ...step, status: "completed" }
                  : step,
              ));
            }
            return;
          }
          if (event.event === "text.delta") {
            const data = event.data as { delta?: string; reset?: boolean };
            if (data.reset) {
              const previous = streamingRef.current;
              if (previous.trim()) {
                setMessages((current) => [...current, {
                  id: `assistant-${Date.now()}-${current.length}`,
                  role: "assistant",
                  text: previous,
                }]);
              }
              streamingRef.current = data.delta ?? "";
            } else {
              streamingRef.current += data.delta ?? "";
            }
            finalText = streamingRef.current;
            setStreamingText(streamingRef.current);
            return;
          }
          if (event.event === "preview.updated") {
            setPreview(event.data as PreviewState);
            setPreviewError(null);
            return;
          }
          if (event.event === "validation") {
            const data = event.data as { issues?: TemplateValidationIssue[] };
            if (data.issues) {
              setDraft((current) => current ? { ...current, issues: data.issues! } : current);
            }
            return;
          }
          if (event.event === "preview.error") {
            const data = event.data as { message?: string };
            setPreviewError(data.message || t("templates.error_preview"));
            return;
          }
          if (event.event === "files.changed") {
            void refreshDraft(target.draft.id);
            return;
          }
          if (event.event === "turn.error") {
            const data = event.data as { message?: string };
            setStreamError(data.message || t("templates.error_chat"));
            setSteps((current) => current.map((step) =>
              step.status === "completed" || step.status === "error" ? step : { ...step, status: "error" },
            ));
            return;
          }
          if (event.event === "turn.finished") {
            const data = event.data as { ok?: boolean; revision?: string; issues?: TemplateValidationIssue[]; message?: string };
            if (data.issues) {
              setDraft((current) => current ? { ...current, issues: data.issues!, revision: data.revision ?? current.revision } : current);
            }
            if (data.message) {
              setMessages((current) => [...current, {
                id: `assistant-${Date.now()}`,
                role: "assistant",
                text: data.message!,
              }]);
            }
            setSteps((current) => current.map((step) =>
              step.status === "completed" || step.status === "error"
                ? step
                : { ...step, status: data.ok === false ? "error" : "completed" },
            ));
            void refreshDraft(target.draft.id);
          }
        },
        { signal: controller.signal },
      );
    } catch (caught) {
      if (!controller.signal.aborted) {
        setStreamError(errorMessage(caught));
      }
    } finally {
      setBusy(false);
      setActivity(null);
      setSteps((current) => current.map((step) =>
        step.status === "completed" || step.status === "error"
          ? step
          : { ...step, status: controller.signal.aborted ? "completed" : "error" },
      ));
      setStreamingText("");
      streamingRef.current = "";
      abortRef.current = null;
      if (finalText) {
        setMessages((current) => [...current, {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          text: finalText,
        }]);
      }
    }
  };

  const handleUploadSupport = async (files: File[], input: HTMLInputElement | null) => {
    if (!props.client || !draft || files.length === 0) return;
    setUploadingSupport(true);
    setError(null);
    try {
      for (const file of files) {
        await props.client.uploadTemplateDraftFile(props.workspaceId, draft.draft.id, file, {
          scope: props.scope,
          kind: "example",
        });
      }
      await refreshDraft(draft.draft.id);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setUploadingSupport(false);
      if (input) input.value = "";
    }
  };

  const handleRemoveSupport = async (path: string) => {
    if (!props.client || !draft) return;
    setError(null);
    try {
      const next = await props.client.updateTemplateDraftFiles(props.workspaceId, draft.draft.id, {
        scope: props.scope,
        changes: [{ path, delete: true }],
      });
      setDraft(next);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const handleSave = async () => {
    if (!props.client || !draft || saving) return;
    setSaving(true);
    setError(null);
    try {
      await props.client.applyTemplateDraft(props.workspaceId, draft.draft.id, {
        scope: props.scope,
        name: name.trim() || draft.manifest?.name,
        description: description.trim() || draft.manifest?.description,
      });
      toast.success(t("templates.apply_success"));
      props.onApplied();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async () => {
    if (!props.client || !draft || undoing) return;
    setUndoing(true);
    setError(null);
    try {
      const next = await props.client.undoTemplateDraft(props.workspaceId, draft.draft.id, { scope: props.scope });
      setDraft(next);
      await refreshPreview(next);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setUndoing(false);
    }
  };

  const handleDiscard = async () => {
    abortRef.current?.abort();
    if (!props.client || !draft) {
      props.onClose();
      return;
    }
    try {
      await props.client.deleteTemplateDraft(props.workspaceId, draft.draft.id, { scope: props.scope });
    } catch {
      // Closing is still the right outcome when cleanup races a timeout.
    }
    setDiscardOpen(false);
    props.onClose();
  };

  const handleRequestClose = () => {
    if (abortRef.current) abortRef.current.abort();
    if (draft) {
      setDiscardOpen(true);
      return;
    }
    props.onClose();
  };

  const currentModel: ModelRef = model
    ? { providerID: model.providerID, modelID: model.modelID }
    : { providerID: "", modelID: "" };
  const selectedModelOption = model
    ? modelPicker.options.find(
        (option) => option.providerID === model.providerID && option.modelID === model.modelID,
      ) ?? null
    : null;
  const behaviorOptions = selectedModelOption?.behaviorOptions ?? [];
  const variantValue = !model?.variant || model.variant === "default" ? "" : model.variant;

  const selectedFileData = selectedFile
    ? draft?.files.find((file) => file.path === selectedFile)
    : null;
  const supportFiles = draft?.files.filter((file) =>
    file.path.startsWith("examples/support/") || /^examples\/source\./.test(file.path)
  ) ?? [];
  const supportFileName = (path: string) => path.split("/").pop() || path;
  const creatingNew = props.mode === "create" && !draft;

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) handleRequestClose();
      }}
    >
      <DialogContent
        className={`flex flex-col overflow-hidden p-0 ${
          creatingNew
            ? "h-auto max-h-[min(92dvh,900px)] w-[min(96vw,832px)] max-w-[832px] lg:w-[min(96vw,832px)] lg:max-w-[832px]"
            : "h-[min(92dvh,960px)] w-[min(96vw,1440px)] max-w-none lg:w-[min(96vw,1440px)] lg:max-w-none"
        }`}
        showCloseButton={false}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{t("templates.studio_title")}</DialogTitle>
          <DialogDescription>{t("templates.studio_subtitle")}</DialogDescription>
        </DialogHeader>

        {creatingNew ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6 sm:p-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-dls-text">
                  <Sparkles size={16} className="text-dls-accent" />
                  {t("templates.create_title")}
                </div>
                <p className="mt-1 max-w-xl text-sm text-dls-secondary">{t("templates.create_description")}</p>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label={t("templates.close")} onClick={handleRequestClose}>
                <X size={16} />
              </Button>
            </div>

            <div className="mt-6 grid max-w-3xl gap-4">
              <TextInput
                label={t("templates.name_label")}
                placeholder={t("templates.name_placeholder")}
                value={createName}
                maxLength={80}
                autoFocus
                onChange={(event) => setCreateName(event.currentTarget.value)}
              />
              <label className="block">
                <div className="mb-1 text-xs font-medium text-dls-secondary">{t("templates.description_label")}</div>
                <Textarea
                  value={createDescription}
                  rows={2}
                  placeholder={t("templates.description_placeholder")}
                  onChange={(event) => setCreateDescription(event.currentTarget.value)}
                />
              </label>
              <label className="block">
                <div className="mb-1 text-xs font-medium text-dls-secondary">{t("templates.instructions_label")}</div>
                <Textarea
                  value={createInstructions}
                  rows={4}
                  placeholder={t("templates.instructions_placeholder")}
                  onChange={(event) => setCreateInstructions(event.currentTarget.value)}
                />
              </label>

              <div className="rounded-xl border border-dashed border-dls-border bg-dls-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-dls-text">{t("templates.example_label")}</div>
                    <p className="mt-1 max-w-lg text-xs leading-5 text-dls-secondary">{t("templates.example_hint")}</p>
                  </div>
                  <input
                    ref={createSupportInputRef}
                    type="file"
                    className="hidden"
                    multiple
                    accept={SUPPORT_FILE_ACCEPT}
                    onChange={(event) => {
                      const files = Array.from(event.currentTarget.files ?? []);
                      if (files.length > 0) setCreateSupportFiles((current) => [...current, ...files]);
                      event.currentTarget.value = "";
                    }}
                  />
                  <Button type="button" variant="outline" size="sm" onClick={() => createSupportInputRef.current?.click()}>
                    <Paperclip size={14} />
                    {t("templates.support_add")}
                  </Button>
                </div>
                {createSupportFiles.length > 0 ? (
                  <ul className="mt-3 space-y-1.5">
                    {createSupportFiles.map((file, index) => (
                      <li key={`${file.name}-${index}`} className="flex items-center gap-2 text-xs text-dls-secondary">
                        <FileText size={14} className="shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{file.name}</span>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("common.remove")}
                          onClick={() => setCreateSupportFiles((current) => current.filter((_, currentIndex) => currentIndex !== index))}
                        >
                          <X size={13} />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {error ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-6 bg-red-2 px-4 py-3 text-sm text-red-11">
                  <CircleAlert size={16} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">{error}</span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => modelPicker.setOpen(true)} disabled={creating || uploadingSupport}>
                  <Sparkles size={13} />
                  <span className="max-w-[240px] truncate">{modelLabel(model)}</span>
                  <ChevronDown size={13} />
                </Button>
                <ModelVariantSelect
                  options={behaviorOptions}
                  title={selectedModelOption?.behaviorTitle}
                  value={variantValue}
                  onChange={(variant) => setModel((current) => current ? { ...current, variant } : current)}
                />
                <Button size="sm" onClick={() => void handleCreate()} disabled={creating || uploadingSupport || !props.canWrite}>
                  {creating || uploadingSupport ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  {uploadingSupport ? t("templates.uploading") : creating ? t("templates.create_busy") : t("templates.create_submit")}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="relative flex h-full min-h-0 flex-col">
            <div className="flex flex-wrap items-center gap-3 border-b border-dls-border px-4 py-3">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <input
                  aria-label={t("templates.name_label")}
                  className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-semibold text-dls-text outline-none hover:border-dls-border focus:border-dls-border"
                  maxLength={80}
                  title={name}
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                />
                <span className="hidden rounded-full bg-dls-hover px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-dls-secondary sm:inline">
                  {draft?.draft.kind === "presentation" ? t("templates.kind_presentation") : t("templates.kind_document")}
                </span>
                {busy ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-dls-secondary">
                    <Loader2 size={12} className="animate-spin" />
                    {t("templates.draft_saved")}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => void handleUndo()} disabled={!draft || busy || undoing || (draft?.snapshots ?? 0) === 0}>
                  {undoing ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />}
                  <span className="hidden sm:inline">{t("templates.undo")}</span>
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setDiscardOpen(true)} disabled={!draft || saving}>
                  <Trash2 size={14} />
                  <span className="hidden sm:inline">{t("templates.discard")}</span>
                </Button>
                <Button size="sm" onClick={() => void handleSave()} disabled={!draft || saving || busy || !props.canWrite}>
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  {saving ? t("templates.saving") : t("templates.save")}
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={t("templates.close")} onClick={handleRequestClose}>
                  <X size={16} />
                </Button>
              </div>
            </div>

            {loading ? (
              <div className="flex flex-1 items-center justify-center gap-2 text-sm text-dls-secondary">
                <Loader2 size={16} className="animate-spin" />
                {t("templates.loading")}
              </div>
            ) : (
              <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(300px,38%)_1fr]">
                <section className="flex min-h-0 flex-col border-b border-dls-border lg:border-b-0 lg:border-r">
                  <div className="flex items-center justify-between px-4 pt-4">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-dls-secondary">{t("templates.chat_title")}</h3>
                    <Button variant="ghost" size="xs" onClick={() => void refreshPreview(draft)} disabled={!draft || previewLoading}>
                      <RefreshCw size={12} />
                      {t("templates.preview_refresh")}
                    </Button>
                  </div>
                  <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
                    {messages.length === 0 && !streamingText ? (
                      <div className="rounded-xl border border-dashed border-dls-border bg-dls-surface px-4 py-6 text-sm text-dls-secondary">
                        {t("templates.studio_subtitle")}
                      </div>
                    ) : null}
                    {messages.map((message) => <ChatMessageRow key={message.id} message={message} />)}
                    {streamingText ? <ChatMessageRow message={{ id: "streaming", role: "assistant", text: streamingText }} /> : null}
                    {steps.length > 0 ? (
                      <div className="space-y-1 rounded-xl border border-dls-border bg-dls-surface px-3 py-2">
                        {steps.map((step) => (
                          <div key={step.id} className="flex items-center gap-2 text-[11px] text-dls-secondary">
                            {step.status === "completed" ? (
                              <CheckCircle2 size={12} className="shrink-0 text-green-11" />
                            ) : step.status === "error" ? (
                              <CircleAlert size={12} className="shrink-0 text-red-11" />
                            ) : (
                              <Loader2 size={12} className="shrink-0 animate-spin" />
                            )}
                            <span className="truncate">{step.label}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {busy ? (
                      <div className="flex items-center gap-2 rounded-xl border border-dls-border bg-dls-surface px-3 py-2 text-xs text-dls-secondary">
                        <Loader2 size={13} className="animate-spin" />
                        <span>
                          {activity ? t("templates.working_tool", { tool: activity }) : t("templates.working")}
                        </span>
                        <span className="ml-auto tabular-nums">{formatElapsed(elapsedMs)}</span>
                      </div>
                    ) : null}
                    <div ref={messagesEndRef} />
                  </div>

                  {streamError ? (
                    <div className="mx-4 mb-2 flex items-start gap-2 rounded-xl border border-red-6 bg-red-2 px-3 py-2 text-xs text-red-11">
                      <CircleAlert size={14} className="mt-0.5 shrink-0" />
                      <span>{streamError}</span>
                    </div>
                  ) : null}

                  <div className="border-t border-dls-border p-3">
                    <Textarea
                      value={prompt}
                      rows={3}
                      placeholder={t("templates.chat_placeholder")}
                      disabled={!draft || !props.canWrite}
                      onChange={(event) => setPrompt(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                          event.preventDefault();
                          void sendMessage(prompt);
                        }
                      }}
                    />
                    {supportFiles.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {supportFiles.map((file) => (
                          <span
                            key={file.path}
                            className="inline-flex max-w-full items-center gap-1 rounded-full bg-dls-hover px-2 py-0.5 text-[11px] text-dls-secondary"
                          >
                            <FileText size={11} className="shrink-0" />
                            <span className="max-w-[180px] truncate">{supportFileName(file.path)}</span>
                            <button
                              type="button"
                              aria-label={t("common.remove")}
                              className="shrink-0 rounded-full text-dls-secondary hover:text-red-11 disabled:opacity-50"
                              disabled={!draft || uploadingSupport || busy}
                              onClick={() => void handleRemoveSupport(file.path)}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => modelPicker.setOpen(true)}
                        disabled={busy}
                      >
                        <Sparkles size={13} />
                        <span className="max-w-[220px] truncate">{modelLabel(model)}</span>
                        <ChevronDown size={13} />
                      </Button>
                      <ModelVariantSelect
                        options={behaviorOptions}
                        title={selectedModelOption?.behaviorTitle}
                        value={variantValue}
                        onChange={(variant) => setModel((current) => current ? { ...current, variant } : current)}
                      />
                      <input
                        ref={editSupportInputRef}
                        type="file"
                        className="hidden"
                        multiple
                        accept={SUPPORT_FILE_ACCEPT}
                        onChange={(event) => {
                          const files = Array.from(event.currentTarget.files ?? []);
                          if (files.length > 0) void handleUploadSupport(files, editSupportInputRef.current);
                        }}
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => editSupportInputRef.current?.click()}
                        disabled={!draft || uploadingSupport || busy}
                      >
                        {uploadingSupport ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />}
                        {supportFiles.length > 0
                          ? `${t("templates.support_add")} (${supportFiles.length})`
                          : t("templates.support_add")}
                      </Button>
                      <div className="ml-auto flex items-center gap-1.5">
                        {busy ? (
                          <Button variant="outline" size="sm" onClick={() => abortRef.current?.abort()}>
                            <Square size={13} />
                            {t("templates.stop")}
                          </Button>
                        ) : (
                          <Button size="sm" onClick={() => void sendMessage(prompt)} disabled={!draft || !prompt.trim() || !props.canWrite}>
                            <Send size={13} />
                            {t("templates.send")}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                <section className="flex min-h-0 flex-col bg-dls-hover/40">
                  <div className="flex flex-wrap items-center gap-2 border-b border-dls-border px-4 py-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-dls-secondary">{t("templates.preview_title")}</h3>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      {(["default", "longo", "vazio"] as const).map((value) => (
                        <Button
                          key={value}
                          variant={variant === value ? "secondary" : "ghost"}
                          size="xs"
                          title={
                            value === "default"
                              ? t("templates.preview_variant_default_hint")
                              : value === "longo"
                                ? t("templates.preview_variant_long_hint")
                                : t("templates.preview_variant_empty_hint")
                          }
                          onClick={() => {
                            setVariant(value);
                            void refreshPreview(draft, value);
                          }}
                          disabled={!draft || previewLoading}
                        >
                          {value === "default"
                            ? t("templates.preview_variant_default")
                            : value === "longo"
                              ? t("templates.preview_variant_long")
                              : t("templates.preview_variant_empty")}
                        </Button>
                      ))}
                      <Button
                        variant={showFields ? "secondary" : "ghost"}
                        size="xs"
                        title={t("templates.preview_fields_hint")}
                        onClick={() => {
                          const next = !showFields;
                          setShowFields(next);
                          void refreshPreview(draft, variant, next);
                        }}
                        disabled={!draft || previewLoading}
                      >
                        <Highlighter size={12} />
                        {t("templates.preview_fields")}
                      </Button>
                      <select
                        aria-label="Zoom"
                        className="h-6 rounded-md border border-dls-border bg-dls-surface px-1.5 text-xs text-dls-text"
                        value={zoom}
                        onChange={(event) => setZoom(Number(event.currentTarget.value))}
                      >
                        {[50, 75, 100, 125].map((value) => <option key={value} value={value}>{value}%</option>)}
                      </select>
                      <Button variant="ghost" size="icon-xs" aria-label={t("templates.preview_refresh")} onClick={() => void refreshPreview(draft)} disabled={!draft || previewLoading}>
                        {previewLoading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                      </Button>
                      <Button variant="ghost" size="xs" onClick={() => setFilesOpen((current) => !current)}>
                        <FileText size={13} />
                        {t("templates.files_title")}
                      </Button>
                    </div>
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-center gap-3 px-4 py-2 text-[11px] text-dls-secondary">
                      {preview ? <span>{t("templates.preview_pages", { count: preview.pages })}</span> : null}
                      {preview && preview.warnings.length > 0 ? (
                        <span className="inline-flex items-center gap-1 text-amber-11">
                          <CircleAlert size={12} />
                          {t("templates.preview_warnings", { count: preview.warnings.length })}
                        </span>
                      ) : null}
                      {draft?.draft.scope === "global" ? <span>{t("templates.scope_global")}</span> : null}
                    </div>
                    <div className="min-h-0 flex-1 overflow-auto p-4 pt-1">
                      {previewError ? (
                        <div className="flex items-start gap-2 rounded-xl border border-red-6 bg-red-2 px-4 py-3 text-sm text-red-11">
                          <CircleAlert size={16} className="mt-0.5 shrink-0" />
                          <span>{previewError}</span>
                        </div>
                      ) : preview ? (
                        <div className="mx-auto origin-top" style={{ zoom: `${zoom}%` }}>
                          <iframe
                            title={t("templates.preview_title")}
                            srcDoc={preview.html}
                            sandbox=""
                            className={`mx-auto block max-w-none border border-dls-border bg-white shadow-sm ${
                              draft?.draft.kind === "presentation" ? "h-[540px] w-[960px]" : "h-[1120px] w-[794px]"
                            }`}
                          />
                        </div>
                      ) : (
                        <div className="flex h-full items-center justify-center text-sm text-dls-secondary">
                          {previewLoading ? <Loader2 size={15} className="animate-spin" /> : t("templates.preview_empty")}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              </div>
            )}

            {error ? (
              <div className="absolute bottom-20 left-1/2 z-20 flex max-w-[90%] -translate-x-1/2 items-start gap-2 rounded-xl border border-red-6 bg-red-2 px-4 py-3 text-sm text-red-11 shadow-lg">
                <CircleAlert size={16} className="mt-0.5 shrink-0" />
                <span>{error}</span>
                <Button variant="ghost" size="icon-xs" aria-label={t("templates.close")} onClick={() => setError(null)}>
                  <X size={13} />
                </Button>
              </div>
            ) : null}

            {filesOpen && draft ? (
              <div className="absolute inset-y-0 right-0 z-10 flex w-80 max-w-[85vw] flex-col border-l border-dls-border bg-dls-surface shadow-xl">
                <div className="flex items-center justify-between border-b border-dls-border px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-dls-text">{t("templates.files_title")}</div>
                    <div className="text-[11px] text-dls-secondary">{t("templates.files_hint")}</div>
                  </div>
                  <Button variant="ghost" size="icon-sm" aria-label={t("templates.close")} onClick={() => setFilesOpen(false)}>
                    <X size={15} />
                  </Button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-2">
                  {draft.files.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs ${
                        selectedFile === file.path ? "bg-dls-hover text-dls-text" : "text-dls-secondary hover:bg-dls-hover"
                      }`}
                      onClick={() => setSelectedFile(file.path)}
                    >
                      <FileText size={13} className="shrink-0" />
                      <span className="truncate">{file.path}</span>
                    </button>
                  ))}
                </div>
                {selectedFileData?.text ? (
                  <pre className="max-h-[38%] overflow-auto border-t border-dls-border bg-dls-bg p-3 text-[11px] leading-5 text-dls-text whitespace-pre-wrap">
                    {selectedFileData.text}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </div>
        )}

        {props.client ? (
          <TemplateModelPicker
            open={modelPicker.open}
            onClose={() => modelPicker.setOpen(false)}
            options={modelPicker.options}
            query={modelPicker.query}
            setQuery={modelPicker.setQuery}
            current={currentModel}
            onSelect={(selected) => {
              setModel({ providerID: selected.providerID, modelID: selected.modelID });
              modelPicker.setOpen(false);
            }}
            onOpenSettings={() => modelPicker.setOpen(false)}
          />
        ) : null}

        <ConfirmModal
          open={discardOpen}
          title={t("templates.discard_title")}
          message={t("templates.discard_message")}
          confirmLabel={t("templates.discard_confirm")}
          cancelLabel={t("common.cancel")}
          variant="danger"
          onConfirm={() => void handleDiscard()}
          onCancel={() => setDiscardOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function TemplateModelPicker(props: {
  open: boolean;
  onClose: () => void;
  options: ReturnType<typeof useModelPicker>["options"];
  query: string;
  setQuery: (value: string) => void;
  current: ModelRef;
  onSelect: (model: ModelRef) => void;
  onOpenSettings: () => void;
}) {
  return (
    <ModelPickerModal
      open={props.open}
      options={props.options}
      query={props.query}
      setQuery={props.setQuery}
      target="template"
      current={props.current}
      onSelect={props.onSelect}
      onBehaviorChange={() => undefined}
      onOpenSettings={props.onOpenSettings}
      onClose={props.onClose}
    />
  );
}
