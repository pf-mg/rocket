/** @jsxImportSource react */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, X } from "lucide-react";
import type {
  ScheduledTaskBatchPreview,
  ScheduledTaskMode,
  ScheduledTaskModel,
  ScheduledTaskNotifications,
  ScheduledTaskPack,
  ScheduledTaskPolicyChange,
  ScheduledTaskPreview,
  ScheduledTaskView,
} from "@openwork/types/scheduled-tasks";

import { WEB_PACKS } from "@/app/lib/permission-packs";
import { createClient, unwrap } from "@/app/lib/opencode";
import { deleteNativeSession, getNativeSession, renameNativeSession } from "@/app/lib/opencode-session-native";
import { resolveWorkspaceEndpoint } from "@/app/lib/workspace-endpoint";
import type { ModelOption, ModelRef } from "@/app/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/sonner";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { ModelPickerModal } from "@/react-app/domains/session/modals/model-picker-modal";
import { AuthorizeFolder, BatchOutputFields, BatchSourceFields, BatchTargetField, CheckRow, SELECT_CLASS, TaskPacksField } from "./batch-fields";
import { batchToForm, formToBatch, initialPacks, movesProcessed, taskPacks, type BatchForm } from "./batch-form";
import {
  changeScheduledTasks,
  useScheduledTasksStore,
  type TaskEditorRequest,
} from "./scheduled-tasks-store";
import { PolicyChangeList } from "./task-actions";
import { describeModel, describeOperation, describeTaskError, formatBytes, formatCount, formatTaskTime, originLabel, weekdayName } from "./task-format";
import {
  defaultScheduleForm,
  formToSchedule,
  localTimezone,
  scheduleToForm,
  taskNameFromPrompt,
  type ScheduleForm,
} from "./task-schedule";
import { sessionTitleAfterSave, taskSessionTitle } from "./task-session-title";
import { useTaskModels, type TaskWorkspace } from "./use-task-models";

const TEST_FILES = 3;
const KINDS: ScheduleForm["kind"][] = ["now", "once", "daily", "weekly"];
/** Monday first. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];

/** Names the session after its task. The task is already saved, so a failure here only keeps the old name. */
async function nameSessionAfterTask(
  connection: { baseUrl: string; token: string },
  saved: ScheduledTaskView,
  previousTaskName?: string,
): Promise<void> {
  const endpoint = resolveWorkspaceEndpoint({ id: saved.workspaceId, workspaceType: "local" }, connection);
  if (!endpoint) return;
  try {
    const session = await getNativeSession(endpoint, saved.sessionId);
    const title = sessionTitleAfterSave({ current: session.title, taskName: saved.name, previousTaskName });
    if (title) await renameNativeSession(endpoint, saved.sessionId, title, session.directory);
  } catch (error) {
    console.warn("[scheduled-tasks] could not name the session", error);
  }
}

/** A batch meant to run now keeps the time it started, which is already past. */
function taskScheduleForm(task: ScheduledTaskView, now: number): ScheduleForm {
  const form = scheduleToForm(task.schedule, now);
  return task.batch && task.schedule.kind === "once" && task.schedule.at <= now ? { ...form, kind: "now" } : form;
}

/** What external consent covers besides the model. */
const sourceKey = (form: BatchForm) => JSON.stringify(formToBatch(form, false)?.source ?? null);

const modelKey = (model: ScheduledTaskModel | null) => model ? `${model.providerID}/${model.modelID}` : "";

function modelLabel(model: ScheduledTaskModel, options: readonly ModelOption[]): string {
  const option = options.find((entry) => entry.providerID === model.providerID && entry.modelID === model.modelID);
  if (!option) return describeModel(model);
  return [option.description, option.title, model.variant].filter(Boolean).join(" · ");
}

export function TaskEditorDialog({ onOpenSession }: { onOpenSession: (workspaceId: string, sessionId: string) => void }) {
  const request = useScheduledTasksStore((state) => state.editor);
  const closeEditor = useScheduledTasksStore((state) => state.closeEditor);
  return (
    <Dialog open={request !== null} onOpenChange={(open) => { if (!open) closeEditor(); }}>
      {request ? <TaskEditor request={request} onClose={closeEditor} onOpenSession={onOpenSession} /> : null}
    </Dialog>
  );
}

function useLocalWorkspaces(): TaskWorkspace[] {
  const connection = useScheduledTasksStore((state) => state.connection);
  const { data } = useQuery({
    queryKey: ["scheduled-task-workspaces", connection?.baseUrl],
    enabled: connection !== null,
    queryFn: () => connection!.client.listWorkspaces(),
  });
  return useMemo(() => (data?.items ?? [])
    .filter((workspace) => workspace.workspaceType !== "remote")
    .map((workspace) => ({
      id: workspace.id,
      name: workspace.displayName?.trim() || workspace.name?.trim() || workspace.path,
      path: workspace.path,
    })), [data]);
}

function TaskEditor({ request, onClose, onOpenSession }: {
  request: TaskEditorRequest;
  onClose: () => void;
  onOpenSession: (workspaceId: string, sessionId: string) => void;
}) {
  const task = request.task;
  const connection = useScheduledTasksStore((state) => state.connection);
  const desktopNotifications = useScheduledTasksStore((state) => state.settings?.desktopNotifications);
  const workspaces = useLocalWorkspaces();
  const [workspaceId, setWorkspaceId] = useState(task?.workspaceId ?? request.workspaceId ?? "");
  const workspace = workspaces.find((entry) => entry.id === workspaceId) ?? null;
  const [name, setName] = useState(task?.name ?? "");
  const [prompt, setPrompt] = useState(task?.prompt ?? request.prompt ?? "");
  const [form, setForm] = useState<ScheduleForm>(() =>
    task ? taskScheduleForm(task, Date.now()) : defaultScheduleForm(Date.now()));
  const [batchForm, setBatchForm] = useState<BatchForm>(() => batchToForm(task?.batch ?? null, task?.packs));
  /** Null follows the workspace until the person chooses. */
  const [chosenPacks, setChosenPacks] = useState<ScheduledTaskPack[] | null>(() => (task ? taskPacks(task) : null));
  const [model, setModel] = useState<ScheduledTaskModel | null>(() => {
    const initial = task?.model ?? request.model;
    return initial?.providerID && initial.modelID ? { ...initial } : null;
  });
  const [fallback, setFallback] = useState<ScheduledTaskModel | null>(task?.fallbackModel ?? null);
  const [mode, setMode] = useState<ScheduledTaskMode>(task?.mode ?? "fully");
  const [includeLastResult, setIncludeLastResult] = useState(task?.includeLastResult ?? false);
  const [runLate, setRunLate] = useState(task?.runLateWithoutAsking ?? false);
  const [notifications, setNotifications] = useState<ScheduledTaskNotifications>(task?.notifications ?? "all");
  // Confirmations are tied to the model and to the files on screen: others ask again.
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(() => {
    const source = sourceKey(batchForm);
    return new Set(task?.externalConsent.map((model) => `${model}|${source}`) ?? []);
  });
  const [picker, setPicker] = useState<"model" | "fallback" | null>(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId && workspaces[0]) setWorkspaceId(workspaces[0].id);
  }, [workspaceId, workspaces]);

  const options = useTaskModels(workspace, [model, fallback]);
  const schedule = formToSchedule(form);
  const startNow = form.kind === "now";
  const repeats = form.kind === "daily" || form.kind === "weekly";
  const overFiles = batchForm.target === "files";
  const batch = formToBatch(batchForm, repeats);
  // The files that are left may still be waiting for a change here.
  const pausedBatch = task?.activeRun?.batch && task.activeRun.status === "paused" ? task.activeRun.batch : null;
  // Now, with the prompt alone, is what the send button already does.
  const plainSend = startNow && !overFiles;
  // The files are counted even before a model is chosen.
  const previewInput = schedule && workspaceId && !plainSend && (overFiles ? batch : model)
    ? { schedule, startNow, batch, model, fallbackModel: fallback, mode }
    : null;
  const preview = useQuery({
    queryKey: ["scheduled-task-preview", workspaceId, previewInput],
    enabled: previewInput !== null && connection !== null,
    placeholderData: (previous) => previous,
    retry: false,
    queryFn: () => connection!.client.previewScheduledTask(workspaceId, previewInput!),
  });
  const summary = previewInput && !preview.isError ? preview.data ?? null : null;
  const packs = chosenPacks ?? initialPacks(summary?.packs, overFiles);
  const fresh = summary !== null && !preview.isPlaceholderData;

  const files = batch ? summary?.batch ?? null : null;
  const unauthorizedPath = fresh ? files?.unauthorizedPath ?? null : null;
  const filesReady = !overFiles || Boolean(files && !files.unauthorizedPath && !files.issue && (files.total > 0 || repeats));

  const consentKey = (value: ScheduledTaskModel | null) => `${modelKey(value)}|${sourceKey(batchForm)}`;
  const consentMissing = Boolean(
    (summary?.requiresModelConsent && !confirmed.has(consentKey(model)))
    || (summary?.requiresFallbackConsent && !confirmed.has(consentKey(fallback))));
  const sameFallback = fallback !== null && modelKey(fallback) === modelKey(model);
  const externalBlocked = Boolean(summary && !summary.externalAllowed
    && (summary.model?.origin === "external" || summary.fallbackModel?.origin === "external"));
  const canSave = fresh && model !== null && filesReady && (startNow || summary.occurrences.length > 0) && prompt.trim().length > 0
    && !consentMissing && !sameFallback && !externalBlocked && !saving;

  const toggleConsent = (key: string, value: boolean) => setConfirmed((current) => {
    const next = new Set(current);
    if (value) next.add(key);
    else next.delete(key);
    return next;
  });

  // With three files or fewer the test would be the batch itself.
  const canTest = canSave && !pausedBatch && (files?.total ?? 0) > TEST_FILES;

  const save = async (testFirst = false) => {
    if (!canSave || !schedule || !model || !connection) return;
    setSaving(testFirst ? "test" : "save");
    setError(null);
    const taskName = name.trim() || taskNameFromPrompt(prompt);
    const input = {
      name: taskName,
      prompt: prompt.trim(),
      batch: batch && { ...batch, allowWeb: packs.some((pack) => WEB_PACKS.includes(pack)) },
      startNow: startNow && !pausedBatch,
      testFirst,
      ...(pausedBatch && startNow ? {} : { schedule }),
      model,
      fallbackModel: fallback,
      mode,
      policy: summary!.policy,
      includeLastResult,
      notifications,
      runLateWithoutAsking: runLate,
      packs,
      confirmScripts: packs.includes("scripts"),
      usesBrowser: packs.includes("browser"),
      confirmExternalModel: confirmed.has(consentKey(model)),
      confirmExternalFallback: confirmed.has(consentKey(fallback)),
    };
    // A session created only for this task leaves with it when saving fails.
    let discardSession: (() => Promise<unknown>) | null = null;
    try {
      let saved: ScheduledTaskView;
      if (task) {
        saved = (await changeScheduledTasks((client) => client.updateScheduledTask(task.workspaceId, task.id, input))).task;
        await nameSessionAfterTask(connection, saved, task.name);
      } else {
        let sessionId = request.sessionId ?? null;
        if (!sessionId) {
          const endpoint = resolveWorkspaceEndpoint(
            { id: workspaceId, workspaceType: "local" },
            { baseUrl: connection.baseUrl, token: connection.token },
          );
          if (!endpoint) throw new Error(t("app.error_connect_first"));
          const session = unwrap(await createClient(endpoint.opencodeBaseUrl, undefined, { mode: "openwork", token: endpoint.token })
            .session.create({ directory: workspace?.path || undefined, title: taskSessionTitle(taskName) }));
          sessionId = session.id;
          discardSession = () => deleteNativeSession(endpoint, session.id);
        }
        const id = sessionId;
        saved = (await changeScheduledTasks((client) => client.createScheduledTask(workspaceId, { ...input, schedule, sessionId: id }))).task;
        if (request.sessionId) await nameSessionAfterTask(connection, saved);
      }
      toast.success(t(testFirst ? "scheduled.batch_testing" : pausedBatch ? "scheduled.updated" : startNow ? "scheduled.batch_started" : task ? "scheduled.updated" : "scheduled.created"), {
        description: saved.nextRunAt ? t("scheduled.next_run", { time: formatTaskTime(saved.nextRunAt) }) : undefined,
      });
      request.onCreated?.(saved);
      onClose();
      if (!task && !request.sessionId) onOpenSession(saved.workspaceId, saved.sessionId);
    } catch (cause) {
      await discardSession?.().catch(() => undefined);
      setError(describeTaskError(cause));
      setSaving(null);
    }
  };

  const updateForm = (change: Partial<ScheduleForm>) => setForm((current) => ({ ...current, ...change }));
  const updateBatch = (change: Partial<BatchForm>) => {
    setBatchForm((current) => ({ ...current, ...change }));
    // Files are usually processed right away, and the prompt alone cannot be.
    if (change.target === "files" && !task && form.kind === "daily") updateForm({ kind: "now" });
    if (change.target === "prompt" && form.kind === "now") updateForm({ kind: "daily" });
  };
  const pickerModel = picker === "fallback" ? fallback : model;
  const applyPicked = (next: ModelRef, variant: string | null) => {
    const value = { providerID: next.providerID, modelID: next.modelID, variant };
    if (picker === "fallback") setFallback(value);
    else setModel(value);
  };

  return (
    <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] lg:max-h-[min(88vh,860px)] lg:max-w-2xl" data-task-editor>
      <DialogHeader>
        <DialogTitle>{t(task ? "scheduled.edit_title" : "scheduled.create_title")}</DialogTitle>
        <DialogDescription>{t("scheduled.editor_description")}</DialogDescription>
      </DialogHeader>

      <form
        id="scheduled-task-form"
        className="-mx-6 min-h-0 space-y-5 overflow-y-auto px-6"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {!task && !request.workspaceId ? (
          <div className="space-y-2">
            <Label htmlFor="scheduled-task-workspace">{t("scheduled.workspace")}</Label>
            <select id="scheduled-task-workspace" className={SELECT_CLASS} value={workspaceId} onChange={(event) => setWorkspaceId(event.currentTarget.value)}>
              {workspaces.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </div>
        ) : null}

        <div className="space-y-2">
          <Label htmlFor="scheduled-task-prompt">{t("scheduled.prompt")}</Label>
          <Textarea
            id="scheduled-task-prompt"
            className="max-h-60 min-h-24 resize-y"
            value={prompt}
            required
            placeholder={t("scheduled.prompt_placeholder")}
            onChange={(event) => setPrompt(event.currentTarget.value)}
          />
          {request.droppedAttachments ? (
            <p className="flex gap-1.5 text-xs text-amber-11">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
              {t("scheduled.attachments_dropped")}
            </p>
          ) : null}
        </div>

        <BatchTargetField form={batchForm} onChange={updateBatch} />
        {overFiles ? (
          <>
            <BatchSourceFields form={batchForm} onChange={updateBatch} preview={files} loading={preview.isFetching && batch !== null} workspacePath={workspace?.path} />
            {unauthorizedPath && connection ? (
              <AuthorizeFolder
                client={connection.client}
                workspaceId={workspaceId}
                path={unauthorizedPath}
                onAuthorized={() => void preview.refetch()}
              />
            ) : null}
            <p className="text-xs text-muted-foreground">{t("scheduled.batch_prompt_hint", { variable: "{{arquivo}}" })}</p>
          </>
        ) : null}

        <div className="space-y-2">
          <Label htmlFor="scheduled-task-name">{t("scheduled.name")}</Label>
          <Input
            id="scheduled-task-name"
            value={name}
            maxLength={120}
            placeholder={taskNameFromPrompt(prompt) || t("scheduled.name_placeholder")}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </div>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-medium">{t("scheduled.when")}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("scheduled.when")}>
            {KINDS.map((kind) => (
              <Button
                key={kind}
                type="button"
                size="sm"
                role="radio"
                aria-checked={form.kind === kind}
                variant={form.kind === kind ? "secondary" : "outline"}
                onClick={() => updateForm({ kind })}
              >
                {t(`scheduled.kind_${kind}`)}
              </Button>
            ))}
          </div>
          {form.kind === "weekly" ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("scheduled.kind_weekly")}>
              {WEEKDAYS.map((day) => {
                const selected = form.daysOfWeek.includes(day);
                return (
                  <Button
                    key={day}
                    type="button"
                    size="sm"
                    aria-pressed={selected}
                    aria-label={weekdayName(day, "long")}
                    variant={selected ? "secondary" : "outline"}
                    onClick={() => updateForm({
                      daysOfWeek: selected ? form.daysOfWeek.filter((value) => value !== day) : [...form.daysOfWeek, day],
                    })}
                  >
                    {weekdayName(day)}
                  </Button>
                );
              })}
            </div>
          ) : null}
          {form.kind === "once" ? (
            <Input
              type="datetime-local"
              className="max-w-64"
              aria-label={t("scheduled.kind_once")}
              value={form.at}
              onChange={(event) => updateForm({ at: event.currentTarget.value })}
            />
          ) : form.kind === "now" ? (
            <p className="text-xs text-muted-foreground">{t(overFiles ? "scheduled.now_hint" : "scheduled.now_plain_hint")}</p>
          ) : (
            <Input
              type="time"
              className="max-w-36"
              aria-label={t("scheduled.time")}
              value={form.time}
              onChange={(event) => updateForm({ time: event.currentTarget.value })}
            />
          )}
          {repeats && form.timezone !== localTimezone() ? (
            <p className="text-xs text-muted-foreground">
              {t("scheduled.other_timezone", { timezone: form.timezone })}{" "}
              <button type="button" className="font-medium text-foreground underline underline-offset-3" onClick={() => updateForm({ timezone: localTimezone() })}>
                {t("scheduled.use_local_timezone", { timezone: localTimezone() })}
              </button>
            </p>
          ) : null}
        </fieldset>

        {overFiles ? (
          <BatchOutputFields form={batchForm} onChange={updateBatch} repeats={repeats} processedFolder={files?.processedDirectory ?? null} />
        ) : null}

        <TaskPacksField
          packs={packs}
          onChange={setChosenPacks}
          preview={summary}
          connectors={overFiles ? { checked: batchForm.allowConnectors, onChange: (allowConnectors) => updateBatch({ allowConnectors }) } : null}
        />

        <div className="grid gap-4 md:grid-cols-2">
          <ModelField
            id="scheduled-task-model"
            label={t("scheduled.model")}
            value={model ? modelLabel(model, options) : t("scheduled.choose_model")}
            onOpen={() => { setQuery(""); setPicker("model"); }}
          />
          <ModelField
            id="scheduled-task-fallback"
            label={t("scheduled.fallback")}
            value={fallback ? modelLabel(fallback, options) : t("scheduled.no_fallback")}
            onOpen={() => { setQuery(""); setPicker("fallback"); }}
            onClear={fallback ? () => setFallback(null) : undefined}
          />
        </div>
        <p className={cn("-mt-3 text-xs", sameFallback ? "text-red-11" : "text-muted-foreground")}>
          {t(sameFallback ? "scheduled.error_scheduled_task_same_fallback" : "scheduled.fallback_hint")}
        </p>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="scheduled-task-mode">{t("scheduled.autonomy")}</Label>
            <select id="scheduled-task-mode" className={SELECT_CLASS} value={mode} onChange={(event) => setMode(event.currentTarget.value === "semi" ? "semi" : "fully")}>
              <option value="fully">{t("scheduled.mode_fully")}</option>
              <option value="semi">{t("scheduled.mode_semi")}</option>
            </select>
            <p className="text-xs text-muted-foreground">{t(`scheduled.mode_${mode}_hint`)}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="scheduled-task-notifications">{t("scheduled.notifications")}</Label>
            <select id="scheduled-task-notifications" className={SELECT_CLASS} value={notifications} onChange={(event) => setNotifications(event.currentTarget.value === "failures" ? "failures" : "all")}>
              <option value="all">{t("scheduled.notify_all")}</option>
              <option value="failures">{t("scheduled.notify_failures")}</option>
            </select>
            {desktopNotifications === "off" ? (
              <p className="text-xs text-amber-11">{t("scheduled.notifications_off")}</p>
            ) : null}
          </div>
        </div>

        <div className="space-y-2.5">
          {overFiles ? null : <CheckRow checked={includeLastResult} onChange={setIncludeLastResult} label={t("scheduled.include_last")} />}
          {startNow ? null : <CheckRow checked={runLate} onChange={setRunLate} label={t("scheduled.run_late")} />}
        </div>

        <TaskSummary
          preview={summary}
          error={preview.isError ? describeTaskError(preview.error) : null}
          timezone={form.timezone}
          startNow={startNow}
          batch={files && !files.unauthorizedPath && !files.issue ? files : null}
          moves={overFiles && movesProcessed(batchForm, repeats)}
          edits={overFiles && batchForm.editOriginals}
          packs={packs}
          connectors={overFiles ? batchForm.allowConnectors : null}
          policyChange={task?.policyChange ?? null}
          model={model ? modelLabel(model, options) : null}
          fallback={fallback ? modelLabel(fallback, options) : null}
        />

        {externalBlocked ? <Warning>{t("scheduled.error_scheduled_task_external_blocked")}</Warning> : null}
        {summary?.requiresModelConsent && model && !externalBlocked ? (
          <ConsentRow
            checked={confirmed.has(consentKey(model))}
            onChange={(value) => toggleConsent(consentKey(model), value)}
            label={overFiles
              ? t(repeats ? "scheduled.consent_batch_repeats" : "scheduled.consent_batch", { model: modelLabel(model, options), count: formatCount(files?.total ?? 0) })
              : t("scheduled.consent_model", { model: modelLabel(model, options) })}
          />
        ) : null}
        {summary?.requiresFallbackConsent && fallback && !externalBlocked ? (
          <ConsentRow
            checked={confirmed.has(consentKey(fallback))}
            onChange={(value) => toggleConsent(consentKey(fallback), value)}
            label={overFiles
              ? t("scheduled.consent_batch_fallback", { model: modelLabel(fallback, options), count: formatCount(files?.total ?? 0) })
              : t("scheduled.consent_fallback", { model: modelLabel(fallback, options) })}
          />
        ) : null}
        {error ? <p role="alert" className="text-sm text-red-11">{error}</p> : null}
      </form>

      <DialogFooter>
        {pausedBatch ? <p className="mr-auto self-center text-xs text-muted-foreground">{t("scheduled.batch_save_changes_hint")}</p> : null}
        {consentMissing && !externalBlocked ? (
          <p className="mr-auto self-center text-xs text-amber-11">{t("scheduled.consent_pending")}</p>
        ) : null}
        <Button type="button" variant="outline" disabled={saving !== null} onClick={onClose}>{t("common.cancel")}</Button>
        <Button type="submit" form="scheduled-task-form" variant={canTest ? "outline" : "default"} disabled={!canSave}>
          {saving === "save" ? t("scheduled.saving")
            : pausedBatch ? t("scheduled.batch_save_changes") : startNow && overFiles ? t("scheduled.batch_run_all", { count: formatCount(files?.total ?? 0) })
              : t(task ? "common.save" : "scheduled.create")}
        </Button>
        {overFiles && !pausedBatch && (files?.total ?? 0) > TEST_FILES ? (
          <Button type="button" disabled={!canTest} data-batch-test onClick={() => void save(true)}>
            {saving === "test" ? t("scheduled.saving") : t("scheduled.batch_test", { count: TEST_FILES })}
          </Button>
        ) : null}
      </DialogFooter>

      <ModelPickerModal
        open={picker !== null}
        options={options}
        query={query}
        setQuery={setQuery}
        subtitle={t(picker === "fallback" ? "scheduled.fallback_hint" : "scheduled.model_hint")}
        target="default"
        current={{ providerID: pickerModel?.providerID ?? "", modelID: pickerModel?.modelID ?? "" }}
        onSelect={(next) => {
          applyPicked(next, modelKey(pickerModel) === modelKey(next) ? pickerModel?.variant ?? null : null);
          setPicker(null);
        }}
        onBehaviorChange={applyPicked}
        onOpenSettings={() => setPicker(null)}
        onClose={() => setPicker(null)}
      />
    </DialogContent>
  );
}

function ModelField({ id, label, value, onOpen, onClear }: {
  id: string;
  label: string;
  value: string;
  onOpen: () => void;
  onClear?: () => void;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-1.5">
        <Button id={id} type="button" variant="outline" className="h-9 min-w-0 flex-1 justify-between gap-2 font-normal" onClick={onOpen}>
          <span className="min-w-0 truncate">{value}</span>
          <ChevronDown className="size-4 shrink-0 opacity-60" />
        </Button>
        {onClear ? (
          <Button type="button" variant="ghost" size="icon" aria-label={t("scheduled.remove_fallback")} title={t("scheduled.remove_fallback")} onClick={onClear}>
            <X className="size-4" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ConsentRow(props: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <div className="rounded-xl border border-amber-7/50 bg-amber-2/40 p-3" data-task-external-consent>
      <CheckRow {...props} />
    </div>
  );
}

function Warning({ children }: { children: string }) {
  return (
    <p className="flex gap-2 rounded-xl border border-amber-7/50 bg-amber-2/40 p-3 text-sm text-amber-11">
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

function TaskSummary({ preview, error, timezone, startNow, batch, moves, edits, packs, connectors, policyChange, model, fallback }: {
  preview: ScheduledTaskPreview | null;
  error: string | null;
  timezone: string;
  startNow: boolean;
  batch: ScheduledTaskBatchPreview | null;
  moves: boolean;
  edits: boolean;
  packs: ScheduledTaskPack[];
  /** Null when the task is not a batch. */
  connectors: boolean | null;
  policyChange: ScheduledTaskPolicyChange | null;
  model: string | null;
  fallback: string | null;
}) {
  const describe = (label: string | null, entry: ScheduledTaskPreview["model"]) =>
    label && entry
      ? `${label} (${originLabel(entry.origin)})${entry.available ? "" : ` · ${t("scheduled.model_unavailable")}`}`
      : label;
  return (
    <section className="space-y-2 rounded-xl border border-border bg-muted/30 p-3 text-sm" aria-label={t("scheduled.summary")} data-task-summary>
      <h3 className="font-medium">{t("scheduled.summary")}</h3>
      {error ? <p className="text-red-11">{error}</p> : !preview ? (
        <p className="text-muted-foreground">{t(startNow ? "scheduled.summary_empty_batch" : "scheduled.summary_empty")}</p>
      ) : (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-muted-foreground [&_dd]:min-w-0 [&_dd]:text-foreground [&_dd]:wrap-anywhere">
          {batch ? (
            <>
              <dt>{t("scheduled.files_label")}</dt>
              <dd data-summary-files>
                {t(batch.total === 1 ? "scheduled.batch_found_one" : "scheduled.batch_found", { count: formatCount(batch.total), size: formatBytes(batch.bytes) })}
              </dd>
              <dt>{t("scheduled.batch_results")}</dt>
              <dd>{batch.outputDirectory}</dd>
              <dt>{t("scheduled.batch_originals")}</dt>
              <dd className={cn((moves || edits) && "text-amber-11")} data-summary-originals>
                {edits ? `${t("scheduled.batch_originals_edited")} ` : ""}
                {moves ? t("scheduled.batch_originals_moved", { folder: batch.processedDirectory ?? "" }) : edits ? "" : t(packs.includes("scripts") ? "scheduled.batch_originals_scripts" : "scheduled.batch_originals_kept")}
              </dd>
            </>
          ) : null}
          <dt>{t("scheduled.next_runs")}</dt>
          <dd>
            {startNow ? t("scheduled.now_summary") : preview.occurrences.length === 0 ? t("scheduled.error_scheduled_task_in_the_past") : (
              <ul>{preview.occurrences.map((time) => <li key={time}>{formatTaskTime(time, timezone)}</li>)}</ul>
            )}
            {preview.warnings.length > 0 ? <p className="mt-1 text-xs text-amber-11">{t("scheduled.dst_warning")}</p> : null}
          </dd>
          {startNow ? null : <><dt>{t("scheduled.timezone")}</dt><dd>{timezone}</dd></>}
          <dt>{t("scheduled.model")}</dt>
          <dd>{describe(model, preview.model)}</dd>
          <dt>{t("scheduled.fallback")}</dt>
          <dd>{fallback ? describe(fallback, preview.fallbackModel) : t("scheduled.no_fallback")}</dd>
          <dt>{t("scheduled.folders")}</dt>
          <dd>{preview.policy.allowedDirectories.join(", ") || t("scheduled.folder_workspace")}</dd>
          <dt>{t("scheduled.operations")}</dt>
          <dd>
            {preview.policy.operations
              .filter((operation) => operation !== "web" && operation !== "browser")
              .map(describeOperation).join(", ") || t("scheduled.none")}
          </dd>
          <dt>{t("scheduled.packs_title")}</dt>
          <dd data-summary-packs={packs.join(",")}>
            {packs.map((pack) => t(`packs.${pack}`)).join(", ") || t("scheduled.none")}
            {packs.some((pack) => WEB_PACKS.includes(pack)) ? <p className="mt-0.5 text-xs text-amber-11">{t("packs.web_warning")}</p> : null}
            {packs.includes("scripts") ? <p className="mt-0.5 text-xs text-amber-11">{t("packs.scripts_warning")}</p> : null}
          </dd>
          {connectors === null ? null : (
            <>
              <dt>{t("scheduled.connectors")}</dt>
              <dd className={cn(connectors && "text-amber-11")}>{t(connectors ? "scheduled.batch_connectors_on" : "scheduled.connectors_off")}</dd>
            </>
          )}
        </dl>
      )}
      {policyChange ? (
        <div className="space-y-2 rounded-lg border border-amber-7/50 bg-amber-2/40 p-2.5 text-xs text-muted-foreground" data-summary-policy>
          <p className="text-amber-11">{t("scheduled.policy_on_save")}</p>
          <PolicyChangeList change={policyChange} />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">{t(startNow ? "scheduled.keep_open_batch" : "scheduled.keep_open")}</p>
    </section>
  );
}
