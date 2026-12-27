/** @jsxImportSource react */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  Folder,
  LoaderCircle,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";

import type {
  OpenworkAutonomyConfig,
  OpenworkAutonomyMode,
  OpenworkAutonomyResponse,
  OpenworkServerClient,
  OpenworkServerStatus,
} from "../../../../app/lib/openwork-server";
import { pickDirectory } from "../../../../app/lib/desktop";
import type { ScheduledTaskPack } from "@openwork/types/scheduled-tasks";
import { sortPacks, WEB_PACKS } from "../../../../app/lib/permission-packs";
import { t } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/sonner";
import { PermissionPacksField } from "@/react-app/design-system/permission-packs-field";
import { SettingsNotice } from "../settings-section";
import {
  LayoutSection,
  LayoutSectionDescription,
  LayoutSectionHeader,
  LayoutSectionTitle,
} from "../settings-layout";

const MODES: Array<{ id: OpenworkAutonomyMode; titleKey: string; bodyKey: string }> = [
  { id: "supervised", titleKey: "autonomy.mode_supervised", bodyKey: "autonomy.mode_supervised_body" },
  { id: "semi", titleKey: "autonomy.mode_semi", bodyKey: "autonomy.mode_semi_body" },
  { id: "fully", titleKey: "autonomy.mode_fully", bodyKey: "autonomy.mode_fully_body" },
];

const OPERATIONS = [
  { id: "read", labelKey: "autonomy.op_read" },
  { id: "write", labelKey: "autonomy.op_write" },
  { id: "external_directory", labelKey: "autonomy.op_external" },
  { id: "question", labelKey: "autonomy.op_question" },
];

const ARTIFACT_TYPES = ["pdf", "docx", "xlsx", "pptx", "csv", "html", "json", "image", "text", "any"];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getFolderName(folder: string): string {
  return folder.split(/[\/\\]/).filter(Boolean).pop() || folder;
}

type FormState = {
  mode: OpenworkAutonomyMode;
  directories: string[];
  operations: string[];
  artifactTypes: string[];
  allowedCommands: string;
  /** Null on a server from before the packs. */
  packs: string[] | null;
};

function splitLines(value: string): string[] {
  return [...new Set(value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
}

function formFromConfig(config: OpenworkAutonomyConfig): FormState {
  return {
    mode: config.defaultMode,
    directories: config.allowedDirectories.slice(),
    operations: config.operations,
    artifactTypes: config.artifactTypes,
    allowedCommands: config.allowedCommands.join("\n"),
    packs: config.packs ?? null,
  };
}

function normalizeDirectory(value: string): string {
  return value.trim().replace(/[\/\\]+$/, "");
}

function buildAutonomyUpdate(
  form: FormState,
  directories: string[],
  config: OpenworkAutonomyConfig | null,
): Partial<OpenworkAutonomyConfig> {
  return {
    defaultMode: form.mode,
    operations: form.operations,
    allowedDirectories: directories,
    artifactTypes: form.artifactTypes,
    allowedCommands: splitLines(form.allowedCommands),
    ...(form.packs ? { packs: form.packs } : {}),
    maxAttempts: config?.maxAttempts ?? 2,
    maxConcurrency: config?.maxConcurrency ?? 1,
    onUnauthorized: form.mode === "fully" ? "block" : "ask",
  };
}

function autonomyUpdateSignature(update: Partial<OpenworkAutonomyConfig>): string {
  return JSON.stringify({
    ...update,
    operations: [...(update.operations ?? [])].sort(),
    allowedDirectories: [...(update.allowedDirectories ?? [])].map(normalizeDirectory),
    artifactTypes: [...(update.artifactTypes ?? [])].sort(),
    allowedCommands: [...(update.allowedCommands ?? [])].sort(),
    packs: update.packs ? [...update.packs].sort() : undefined,
  });
}

export function AutonomyPanel({
  openworkServerClient,
  openworkServerStatus,
  runtimeWorkspaceId,
  workspaceRoot = "",
  refreshToken,
}: {
  openworkServerClient: OpenworkServerClient | null;
  openworkServerStatus: OpenworkServerStatus;
  runtimeWorkspaceId: string | null;
  workspaceRoot?: string;
  refreshToken?: number;
}) {
  const [autonomy, setAutonomy] = useState<OpenworkAutonomyResponse | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [manualDirectory, setManualDirectory] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const initialized = useRef(false);
  const savingRef = useRef(false);
  const pendingSaveRef = useRef(false);
  const changeVersionRef = useRef(0);
  const lastSavedSignatureRef = useRef<string | null>(null);
  const selfChangeRef = useRef(false);
  const saveDefaultsRef = useRef<() => Promise<void>>(async () => {});
  const client = openworkServerClient;
  const workspaceId = runtimeWorkspaceId;
  const available = Boolean(client && workspaceId && openworkServerStatus === "connected");
  const normalizedWorkspaceRoot = normalizeDirectory(workspaceRoot);

  const load = useCallback(async () => {
    if (!client || !workspaceId) return;
    try {
      const next = await client.getAutonomy(workspaceId);
      setAutonomy(next);
      if (!initialized.current) {
        initialized.current = true;
        const nextForm = formFromConfig(next.config);
        const nextDirectories = normalizedWorkspaceRoot
          ? [
              normalizedWorkspaceRoot,
              ...nextForm.directories.filter(
                (entry) => normalizeDirectory(entry) !== normalizedWorkspaceRoot,
              ),
            ]
          : nextForm.directories;
        lastSavedSignatureRef.current = autonomyUpdateSignature(
          buildAutonomyUpdate(nextForm, nextDirectories, next.config),
        );
        setForm(nextForm);
      }
      setError(null);
    } catch (loadError) {
      setError(errorText(loadError));
    }
  }, [client, normalizedWorkspaceRoot, workspaceId]);

  useEffect(() => {
    initialized.current = false;
    setAutonomy(null);
    setForm(null);
    setDirty(false);
    setSaveError(null);
    setError(null);
    void load();
  }, [load, refreshToken]);

  useEffect(() => {
    const onChanged = () => {
      if (selfChangeRef.current) {
        selfChangeRef.current = false;
        return;
      }
      initialized.current = false;
      setDirty(false);
      void load();
    };
    window.addEventListener("openwork-autonomy-config-changed", onChanged);
    return () => window.removeEventListener("openwork-autonomy-config-changed", onChanged);
  }, [load]);

  const markDirty = () => {
    changeVersionRef.current += 1;
    setSaveError(null);
    setDirty(true);
  };

  const updateForm = <Key extends keyof FormState>(key: Key, value: FormState[Key]) => {
    markDirty();
    setForm((current) => current ? { ...current, [key]: value } : current);
  };

  const toggleList = (key: "operations" | "artifactTypes", value: string) => {
    markDirty();
    setForm((current) => {
      if (!current) return current;
      const values = current[key];
      return {
        ...current,
        [key]: values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value],
      };
    });
  };

  /** Internet and browser are operations; the other packs check commands. */
  const changePacks = (next: ScheduledTaskPack[]) => {
    markDirty();
    setForm((current) => current ? {
      ...current,
      operations: [
        ...current.operations.filter((entry) => !(WEB_PACKS as readonly string[]).includes(entry)),
        ...next.filter((pack) => WEB_PACKS.includes(pack)),
      ],
      packs: current.packs && next.filter((pack) => !WEB_PACKS.includes(pack)),
    } : current);
  };

  const directories = useMemo(() => {
    const values = form?.directories ?? [];
    const root = normalizedWorkspaceRoot;
    return root ? [root, ...values.filter((entry) => normalizeDirectory(entry) !== root)] : values;
  }, [form?.directories, normalizedWorkspaceRoot]);

  const addDirectory = (value: string) => {
    const normalized = normalizeDirectory(value);
    if (!normalized) return;
    markDirty();
    setForm((current) => {
      if (!current) return current;
      if (current.directories.some((entry) => normalizeDirectory(entry) === normalized)) return current;
      return { ...current, directories: [...current.directories, normalized] };
    });
    setManualDirectory("");
  };

  const pickAuthorizedDirectory = useCallback(async () => {
    try {
      const selection = await pickDirectory({ title: t("autonomy.add_directory") });
      const folder = typeof selection === "string"
        ? selection
        : Array.isArray(selection)
          ? selection[0]
          : null;
      if (folder) addDirectory(folder);
    } catch (pickError) {
      toast.error(errorText(pickError));
    }
  }, []);

  const removeDirectory = (folder: string) => {
    if (normalizedWorkspaceRoot && normalizeDirectory(folder) === normalizedWorkspaceRoot) return;
    markDirty();
    setForm((current) => current
      ? { ...current, directories: current.directories.filter((entry) => normalizeDirectory(entry) !== normalizeDirectory(folder)) }
      : current);
  };

  const saveDefaults = useCallback(async () => {
    if (!client || !workspaceId || !form) return;
    const update = buildAutonomyUpdate(form, directories, autonomy?.config ?? null);
    const signature = autonomyUpdateSignature(update);
    if (signature === lastSavedSignatureRef.current) {
      setSaveError(null);
      setDirty(false);
      return;
    }
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return;
    }
    savingRef.current = true;
    pendingSaveRef.current = false;
    const version = changeVersionRef.current;
    setBusy(true);
    try {
      const result = await client.updateAutonomyConfig(workspaceId, update);
      lastSavedSignatureRef.current = signature;
      setAutonomy(result);
      setError(null);
      setSaveError(null);
      if (changeVersionRef.current === version) {
        setForm(formFromConfig(result.config));
        setDirty(false);
      }
      selfChangeRef.current = true;
      window.dispatchEvent(new CustomEvent("openwork-autonomy-config-changed"));
    } catch (persistError) {
      setSaveError(errorText(persistError));
      toast.error(errorText(persistError));
    } finally {
      savingRef.current = false;
      setBusy(false);
      if (pendingSaveRef.current) {
        pendingSaveRef.current = false;
        window.setTimeout(() => {
          void saveDefaultsRef.current();
        }, 0);
      }
    }
  }, [autonomy, client, directories, form, workspaceId]);

  useEffect(() => {
    saveDefaultsRef.current = saveDefaults;
  }, [saveDefaults]);

  useEffect(() => {
    if (!dirty || !form || !client || !workspaceId) return;
    const timer = setTimeout(() => {
      void saveDefaultsRef.current();
    }, 700);
    return () => clearTimeout(timer);
  }, [client, dirty, form, workspaceId]);

  const summary = useMemo(() => {
    if (!form) return null;
    return t("autonomy.defaults_summary", undefined, {
      mode: form.mode === "fully"
        ? t("autonomy.mode_fully")
        : form.mode === "semi"
          ? t("autonomy.mode_semi")
          : t("autonomy.mode_supervised"),
      directories: String(directories.length),
      types: String(form.artifactTypes.length),
    });
  }, [directories.length, form]);

  if (!available) {
    return (
      <div className="flex w-full flex-col gap-6">
        <LayoutSection>
          <LayoutSectionHeader>
            <LayoutSectionTitle>{t("autonomy.defaults_title")}</LayoutSectionTitle>
            <LayoutSectionDescription>{t("autonomy.unavailable")}</LayoutSectionDescription>
          </LayoutSectionHeader>
          {error ? <SettingsNotice tone="error">{error}</SettingsNotice> : null}
        </LayoutSection>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-6">
      <LayoutSection>
        <LayoutSectionHeader>
          <LayoutSectionTitle>
            <ShieldCheck size={16} aria-hidden="true" />
            {t("autonomy.defaults_title")}
          </LayoutSectionTitle>
          <LayoutSectionDescription>{t("autonomy.defaults_description")}</LayoutSectionDescription>
        </LayoutSectionHeader>

        {error ? <SettingsNotice tone="error">{error}</SettingsNotice> : null}
        <SettingsNotice>{t("autonomy.composer_hint")}</SettingsNotice>

        {form ? (
          <div className="flex w-full flex-col gap-5">
            <section className="overflow-hidden rounded-3xl border border-dls-border bg-dls-card">
              <div className="flex flex-col gap-4 border-b border-dls-border px-5 py-4 @lg/settings:flex-row @lg/settings:items-center @lg/settings:justify-between">
                <div className="flex min-w-0 flex-col gap-1">
                  <h3 className="text-sm font-semibold text-dls-text">{t("autonomy.default_mode_title")}</h3>
                  <p className="text-xs text-muted-foreground">{t("autonomy.default_mode_description")}</p>
                </div>
                {summary ? (
                  <span className="shrink-0 self-start rounded-full border border-dls-border bg-dls-hover px-3 py-1 text-[11px] font-medium text-muted-foreground @lg/settings:self-auto">
                    {summary}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-col gap-5 p-5">
                <div className="grid gap-2 @lg/settings:grid-cols-3" role="radiogroup" aria-label={t("autonomy.default_mode_title")}>
                  {MODES.map((mode) => {
                    const selected = form.mode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className={`relative flex min-h-32 flex-col gap-2 rounded-2xl border p-4 text-left transition-all ${
                          selected
                            ? "border-blue-8 bg-blue-2/70 shadow-sm ring-1 ring-blue-8/30"
                            : "border-dls-border bg-dls-surface hover:border-blue-7/40 hover:bg-dls-hover"
                        }`}
                        onClick={() => updateForm("mode", mode.id)}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-dls-text">{t(mode.titleKey)}</span>
                          {selected
                            ? <CheckCircle2 size={16} className="shrink-0 text-blue-10" aria-hidden="true" />
                            : <span className="size-4 shrink-0 rounded-full border border-dls-border" aria-hidden="true" />}
                        </span>
                        <span className="text-xs leading-5 text-muted-foreground">{t(mode.bodyKey)}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="overflow-hidden rounded-2xl border border-dls-border">
                  <div className="flex flex-col gap-3 bg-dls-hover/40 px-4 py-3 @lg/settings:flex-row @lg/settings:items-center @lg/settings:justify-between">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-semibold text-dls-text">{t("autonomy.allowed_dirs")}</span>
                      <span className="text-xs text-muted-foreground">{t("autonomy.allowed_dirs_hint")}</span>
                    </div>
                    <Button type="button" size="sm" variant="outline" onClick={() => void pickAuthorizedDirectory()}>
                      <Plus size={14} />
                      {t("autonomy.add_directory")}
                    </Button>
                  </div>

                  <ul className="max-h-64 w-full divide-y divide-dls-border overflow-y-auto overflow-x-hidden">
                    {directories.map((folder) => {
                      const isRoot = normalizedWorkspaceRoot && normalizeDirectory(folder) === normalizedWorkspaceRoot;
                      return (
                        <li key={folder} className="flex w-full items-center gap-3 px-4 py-3">
                          <Folder size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-sm font-medium text-dls-text">{getFolderName(folder)}</span>
                              {isRoot ? (
                                <span className="shrink-0 rounded-full border border-dls-border bg-dls-hover px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                                  {t("context_panel.workspace_root_badge")}
                                </span>
                              ) : null}
                            </span>
                            <span className="block w-full overflow-x-auto whitespace-nowrap pb-0.5 font-mono text-xs text-muted-foreground">
                              {folder}
                            </span>
                          </div>
                          {!isRoot ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="shrink-0 text-muted-foreground hover:text-destructive"
                              onClick={() => removeDirectory(folder)}
                              aria-label={t("autonomy.remove_directory", undefined, { name: getFolderName(folder) })}
                              title={t("autonomy.remove_directory", undefined, { name: getFolderName(folder) })}
                            >
                              <Trash2 size={14} />
                            </Button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>

                  <details className="border-t border-dls-border p-3">
                    <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-dls-text">
                      {t("autonomy.add_manual_directory")}
                    </summary>
                    <div className="mt-2 flex flex-col gap-2 @lg/settings:flex-row">
                      <Input
                        value={manualDirectory}
                        onChange={(event) => setManualDirectory(event.target.value)}
                        placeholder={t("autonomy.directory_placeholder")}
                        className="font-mono text-xs"
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          addDirectory(manualDirectory);
                        }}
                      />
                      <Button type="button" variant="outline" onClick={() => addDirectory(manualDirectory)} disabled={!manualDirectory.trim()}>
                        <Plus size={14} />
                        {t("autonomy.add")}
                      </Button>
                    </div>
                  </details>
                </div>
              </div>
            </section>

            <section className="flex flex-col gap-3 rounded-3xl border border-dls-border bg-dls-card p-5">
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold text-dls-text">{t("packs.title")}</h3>
                <p className="text-xs text-muted-foreground">{t("packs.settings_hint")}</p>
              </div>
              {form.packs ? null : <SettingsNotice>{t("scheduled.packs_restart")}</SettingsNotice>}
              <PermissionPacksField
                packs={sortPacks([...(form.packs ?? []), ...form.operations])}
                shown={form.packs ? undefined : WEB_PACKS}
                programs={autonomy?.programs}
                onChange={changePacks}
              />
              <details open={form.operations.includes("shell") || undefined} data-autonomy-advanced>
                <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-dls-text">
                  {t("autonomy.advanced_commands")}
                </summary>
                <div className="mt-3 flex flex-col gap-2.5">
                  <label className="flex items-start gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={form.operations.includes("shell")}
                      onChange={() => toggleList("operations", "shell")}
                      className="mt-0.5 size-3.5 shrink-0"
                    />
                    <span>
                      {t("autonomy.op_shell")}
                      <span className="block text-xs text-amber-11">{t("autonomy.advanced_warning")}</span>
                    </span>
                  </label>
                  <label className="text-xs font-medium" htmlFor="autonomy-allowed-commands">{t("autonomy.allowed_commands")}</label>
                  <Textarea
                    id="autonomy-allowed-commands"
                    value={form.allowedCommands}
                    disabled={!form.operations.includes("shell")}
                    onChange={(event) => updateForm("allowedCommands", event.currentTarget.value)}
                    className="max-h-60 min-h-28 font-mono text-xs"
                    spellCheck={false}
                  />
                  <p className="text-xs text-muted-foreground">{t("autonomy.allowed_commands_hint")}</p>
                </div>
              </details>
            </section>

            <section className="grid gap-5 @xl/settings:grid-cols-2">
              <div className="flex flex-col gap-3 rounded-3xl border border-dls-border bg-dls-card p-5">
                <div className="flex flex-col gap-1">
                  <h3 className="text-sm font-semibold text-dls-text">{t("autonomy.operations")}</h3>
                  <p className="text-xs text-muted-foreground">{t("autonomy.operations_hint")}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {OPERATIONS.map((operation) => {
                    const checked = form.operations.includes(operation.id);
                    return (
                      <label
                        key={operation.id}
                        title={operation.id === "question" ? t("autonomy.op_question_hint") : undefined}
                        className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors ${
                          checked ? "border-blue-8 bg-blue-2 text-blue-11" : "border-dls-border bg-dls-surface text-muted-foreground hover:bg-dls-hover"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleList("operations", operation.id)}
                          className="size-3.5 shrink-0"
                        />
                        {t(operation.labelKey)}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col gap-3 rounded-3xl border border-dls-border bg-dls-card p-5">
                <div className="flex flex-col gap-1">
                  <h3 className="text-sm font-semibold text-dls-text">{t("autonomy.artifact_types")}</h3>
                  <p className="text-xs text-muted-foreground">{t("autonomy.artifact_types_hint")}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {ARTIFACT_TYPES.map((type) => {
                    const checked = form.artifactTypes.includes(type);
                    return (
                      <label
                        key={type}
                        className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors ${
                          checked ? "border-blue-8 bg-blue-2 text-blue-11" : "border-dls-border bg-dls-surface text-muted-foreground hover:bg-dls-hover"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleList("artifactTypes", type)}
                          className="size-3.5 shrink-0"
                        />
                        {type}
                      </label>
                    );
                  })}
                </div>
              </div>
            </section>

            <div className="flex flex-col gap-1 px-1 @lg/settings:flex-row @lg/settings:items-center @lg/settings:justify-between">
              <p className="text-xs text-muted-foreground">{t("autonomy.save_hint")}</p>
              <span aria-live="polite" className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                {busy || (dirty && !saveError) ? (
                  <>
                    <LoaderCircle size={12} className="animate-spin" aria-hidden="true" />
                    {t("autonomy.autosave_saving")}
                  </>
                ) : saveError ? (
                  <>
                    <CircleAlert size={12} className="text-red-10" aria-hidden="true" />
                    <span className="text-red-11">{t("autonomy.autosave_failed")}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={12} aria-hidden="true" />
                    {t("autonomy.autosave_saved")}
                  </>
                )}
              </span>
            </div>
          </div>
        ) : (
          <SettingsNotice>{t("autonomy.loading")}</SettingsNotice>
        )}
      </LayoutSection>
    </div>
  );
}
