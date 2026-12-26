/** @jsxImportSource react */
import {
  ChartNoAxesColumnIncreasing,
  FolderPlus,
  Loader2,
  XCircle,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import type { WorkspacePreset } from "../../../app/types";
import { t } from "../../../i18n";
import type { CreateWorkspaceOptions } from "./types";
import {
  errorBannerClass,
  inputClass,
  inputLabelClass,
  modalBodyClass,
  pillGhostClass,
  pillSecondaryClass,
  sectionBodyClass,
  sectionTitleClass,
  softCardClass,
  surfaceCardClass,
  tagClass,
  warningBannerClass,
} from "./modal-styles";

export type CreateWorkspaceProgressStep = {
  key: string;
  label: string;
  status: "pending" | "active" | "done" | "error";
  detail?: string | null;
};

export type CreateWorkspaceProgressSnapshot = {
  runId: string;
  startedAt: number;
  stage: string;
  error: string | null;
  steps: CreateWorkspaceProgressStep[];
  logs: string[];
};

export type CreateWorkspaceLocalPanelProps = {
  selectedFolder: string | null;
  hasSelectedFolder: boolean;
  pickingFolder: boolean;
  onPickFolder: () => void;
  workspaceName: string;
  /** Folder name, used when the field is left blank. */
  suggestedWorkspaceName: string;
  onWorkspaceNameInput: (value: string) => void;
  projectLabel: string;
  onProjectLabelInput: (value: string) => void;
  showProjectLabel: boolean;
  ragEnabled?: boolean;
  onRagEnabledChange?: (enabled: boolean) => void;
  submitting: boolean;
  localError: string | null;
  onClose: () => void;
  onSubmit: () => void;
  confirmLabel?: string;
  workerLabel?: string;
  onConfirmWorker?: (preset: WorkspacePreset, folder: string | null, options?: CreateWorkspaceOptions) => void;
  preset: WorkspacePreset;
  workerSubmitting: boolean;
  workerDisabled: boolean;
  workerDisabledReason: string | null;
  workerCtaLabel?: string;
  workerCtaDescription?: string;
  onWorkerCta?: () => void;
  workerRetryLabel?: string;
  onWorkerRetry?: () => void;
  workerDebugLines: string[];
  progress: CreateWorkspaceProgressSnapshot | null;
  elapsedSeconds: number;
  showProgressDetails: boolean;
  onToggleProgressDetails: () => void;
};

function stepIcon(status: CreateWorkspaceProgressStep["status"]) {
  if (status === "done")
    return <XCircle size={16} className="text-emerald-10" />;
  if (status === "active")
    return <Loader2 size={16} className="animate-spin text-dls-accent" />;
  if (status === "error") return <XCircle size={16} className="text-red-10" />;
  return <div className="size-4 rounded-full border-2 border-dls-border" />;
}

function toKeyedLines(lines: string[]) {
  let offset = 0;
  return lines.map((line) => {
    const key = `${offset}:${line}`;
    offset += line.length + 1;
    return { key, line };
  });
}

function stepTextClass(status: CreateWorkspaceProgressStep["status"]) {
  if (status === "done") return "text-dls-text font-medium";
  if (status === "active") return "text-dls-text font-semibold";
  if (status === "error") return "text-red-11 font-medium";
  return "text-dls-secondary";
}

export function CreateWorkspaceLocalPanel(
  props: CreateWorkspaceLocalPanelProps,
) {
  const progress = props.progress;
  const hasProjectLabel = props.projectLabel.trim().length > 0;

  return (
    <>
      <div
        className={`${modalBodyClass} transition-opacity duration-300 ${props.submitting ? "pointer-events-none opacity-40" : "opacity-100"}`}
      >
        <div className="space-y-4">
          <div className={surfaceCardClass}>
            <div className={sectionTitleClass}>
              {t("welcome.folder_title")}
            </div>
            <div className={sectionBodyClass}>
              {t("welcome.folder_summary")}
            </div>

            <div className="mt-3 flex items-center gap-2 rounded-xl border border-dls-border bg-dls-hover py-1.5 pl-4 pr-1.5">
              {props.hasSelectedFolder ? (
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[12px] text-dls-text"
                  title={props.selectedFolder ?? undefined}
                >
                  {props.selectedFolder}
                </span>
              ) : (
                <span className="min-w-0 flex-1 truncate text-[13px] text-dls-secondary">
                  {t("dashboard.no_folder_selected")}
                </span>
              )}
              <button
                type="button"
                data-tour="create-workspace-folder"
                onClick={props.onPickFolder}
                disabled={props.pickingFolder || props.submitting}
                className={`${pillSecondaryClass} shrink-0`}
              >
                {props.pickingFolder ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <FolderPlus size={14} />
                )}
                {props.hasSelectedFolder
                  ? t("dashboard.change")
                  : t("dashboard.select_folder")}
              </button>
            </div>

            <label className="mt-4 grid gap-2">
              <span className={inputLabelClass}>
                {t("dashboard.workspace_name")}
              </span>
              <input
                type="text"
                value={props.workspaceName}
                onChange={(event) => props.onWorkspaceNameInput(event.currentTarget.value)}
                placeholder={props.suggestedWorkspaceName || t("dashboard.workspace_name_placeholder")}
                disabled={props.submitting}
                className={inputClass}
              />
            </label>

            {props.showProjectLabel ? (
              <Accordion
                multiple
                defaultValue={hasProjectLabel ? ["analytics"] : []}
                className="mt-4 overflow-hidden rounded-[20px] border-dls-border bg-dls-hover/60 shadow-none before:hidden"
              >
                <AccordionItem value="analytics" className="border-b-0">
                  <AccordionTrigger className="items-center px-4 py-4 hover:no-underline focus-visible:ring-2 focus-visible:ring-[rgba(var(--dls-accent-rgb),0.18)]">
                    <span className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl border border-dls-border bg-dls-surface text-dls-text">
                        <ChartNoAxesColumnIncreasing size={17} className="shrink-0 text-current" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[14px] font-semibold text-dls-text">
                          {t("dashboard.want_more_analytics")}
                        </span>
                        <span className="mt-1 block text-[12px] leading-5 text-dls-secondary">
                          {t("dashboard.analytics_hint")}
                        </span>
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-3 px-4 pb-4">
                    <div>
                      <label className="text-[13px] font-medium text-dls-text">
                        {t("dashboard.project_name")} <span className="text-dls-secondary">({t("dashboard.optional")})</span>
                      </label>
                      <input
                        type="text"
                        value={props.projectLabel}
                        onChange={(event) => props.onProjectLabelInput(event.currentTarget.value)}
                        placeholder="Billing API"
                        disabled={props.submitting}
                        className="mt-2 w-full rounded-[20px] border border-dls-border bg-dls-surface px-4 py-3 text-[14px] text-dls-text outline-none placeholder:text-dls-secondary transition-colors focus:border-dls-accent disabled:cursor-not-allowed disabled:opacity-60"
                      />
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            ) : null}
            {props.onRagEnabledChange ? (
              <div className="mt-4 flex items-start justify-between gap-3 rounded-[16px] border border-dls-border bg-dls-hover/60 px-3.5 py-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-dls-text">
                    Base de conhecimento (RAG)
                  </div>
                  <div className="mt-0.5 text-[11.5px] leading-4 text-dls-secondary">
                    Indexa os documentos do workspace (texto, Markdown, PDF, Office e ZIPs) para responder com base neles.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={props.ragEnabled === true}
                  aria-label="Ativar RAG neste workspace"
                  disabled={props.submitting}
                  onClick={() => props.onRagEnabledChange?.(!props.ragEnabled)}
                  className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors ${
                    props.ragEnabled ? "border-sky-500 bg-sky-500" : "border-dls-border bg-dls-surface"
                  }`}
                >
                  <span
                    className={`absolute left-0 top-0.5 size-3.5 rounded-full bg-white shadow transition-transform ${
                      props.ragEnabled ? "translate-x-4.5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
            ) : null}
          </div>

        </div>
      </div>

    <DialogFooter className="flex-col gap-3">
        {props.submitting && progress ? (
          <div className={softCardClass}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-dls-text">
                  {progress.error ? (
                    <XCircle size={14} className="text-red-11" />
                  ) : (
                    <Loader2 size={14} className="animate-spin text-dls-accent" />
                  )}
                                    {t("dashboard.sandbox_setup")}
                </div>
                <div className="mt-1 truncate text-[14px] leading-snug text-dls-text">
                  {progress.stage}
                </div>
                <div className="mt-1 font-mono text-[10px] uppercase tracking-wider text-dls-secondary">
                  {props.elapsedSeconds}s
                </div>
              </div>
              <button
                type="button"
                className={pillGhostClass}
                onClick={props.onToggleProgressDetails}
              >
                {props.showProgressDetails ? t("dashboard.hide_logs") : t("dashboard.show_logs")}
              </button>
            </div>

            {progress.error ? (
              <div className={`mt-3 ${errorBannerClass}`}>{progress.error}</div>
            ) : null}

            <div className="mt-4 grid gap-2.5">
              {progress.steps.map((step) => (
                <div key={step.key} className="flex items-center gap-3">
                  <div className="flex size-5 shrink-0 items-center justify-center">
                    {stepIcon(step.status)}
                  </div>
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                    <div
                      className={`text-[12px] ${stepTextClass(step.status)} transition-colors duration-200`.trim()}
                    >
                      {step.label}
                    </div>
                    {step.detail?.trim() ? (
                      <div
                        className={`${tagClass} max-w-[120px] truncate font-mono`}
                      >
                        {step.detail}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            {props.showProgressDetails && progress.logs.length > 0 ? (
              <div className={`mt-3 ${softCardClass}`}>
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-dls-secondary">
                  {t("dashboard.live_logs")}
                </div>
                <div className="max-h-[120px] space-y-0.5 overflow-y-auto">
                  {toKeyedLines(progress.logs.slice(-10)).map(({ key, line }) => (
                    <div
                      key={`${progress.runId}-log-${key}`}
                      className="break-all font-mono text-[10px] leading-tight text-dls-text"
                    >
                      {line}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {props.onConfirmWorker &&
        props.workerDisabled &&
        props.workerDisabledReason ? (
          <div className={warningBannerClass}>
            <div className="font-semibold text-amber-12">
              {t("dashboard.sandbox_get_ready_title")}
            </div>
            <div className="mt-1 leading-relaxed">
              {props.workerDisabledReason || props.workerCtaDescription}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {props.onWorkerCta && props.workerCtaLabel?.trim() ? (
                <button
                  type="button"
                  className={pillSecondaryClass}
                  onClick={props.onWorkerCta}
                  disabled={props.submitting}
                >
                  {props.workerCtaLabel}
                </button>
              ) : null}
              {props.onWorkerRetry && props.workerRetryLabel?.trim() ? (
                <button
                  type="button"
                  className={pillGhostClass}
                  onClick={props.onWorkerRetry}
                  disabled={props.submitting}
                >
                  {props.workerRetryLabel}
                </button>
              ) : null}
            </div>
            {props.workerDebugLines.length > 0 ? (
              <details
                className={`mt-3 ${softCardClass} text-[11px] text-dls-text`}
              >
                <summary className="cursor-pointer text-[12px] font-semibold text-dls-text">
                  {t("dashboard.docker_debug_details")}
                </summary>
                <div className="mt-2 space-y-1 break-words font-mono">
                  {toKeyedLines(props.workerDebugLines).map(({ key, line }) => (
                    <div key={`docker-line-${key}`}>{line}</div>
                  ))}
                </div>
              </details>
            ) : null}
          </div>
        ) : null}

        {props.localError ? (
          <div className="mb-3 whitespace-pre-line rounded-[20px] border border-red-7/20 bg-red-1/40 px-4 py-3 text-[13px] text-red-11">
            {props.localError}
          </div>
        ) : null}

        <div className="flex justify-end gap-3">
          <DialogClose
            disabled={props.submitting}
            render={<Button variant="outline" disabled={props.submitting} />}
          >
            {t("common.cancel")}
          </DialogClose>
          {props.onConfirmWorker ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                props.onConfirmWorker?.(props.preset, props.selectedFolder, {
                  name: props.workspaceName.trim() || null,
                  projectLabel: props.projectLabel.trim() || null,
                })
              }
              disabled={
                !props.selectedFolder ||
                props.submitting ||
                props.workerSubmitting ||
                props.workerDisabled
              }
              title={
                !props.selectedFolder
                  ? t("dashboard.choose_folder_continue")
                  : props.workerDisabledReason || undefined
              }
            >
              {props.workerSubmitting ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin" />
                  {t("dashboard.sandbox_checking_docker")}
                </span>
              ) : (
                (props.workerLabel ??
                  t("dashboard.create_sandbox_confirm"))
              )}
            </Button>
          ) : null}
          <Button
            type="button"
            data-tour="create-workspace-confirm"
            onClick={() => void props.onSubmit()}
            disabled={!props.selectedFolder || props.submitting}
            title={
              !props.selectedFolder
                ? t("dashboard.choose_folder_continue")
                : undefined
            }
          >
            {props.submitting ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 size={16} className="animate-spin" />
                {t("dashboard.creating")}
              </span>
            ) : (
              (props.confirmLabel ??
                t("dashboard.create_workspace_confirm"))
            )}
          </Button>
        </div>
    </DialogFooter>
    </>
  );
}
