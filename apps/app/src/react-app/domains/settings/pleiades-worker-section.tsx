/** @jsxImportSource react */
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";
import {
  pleiadesWorkerInstall,
  pleiadesWorkerPause,
  pleiadesWorkerResume,
  pleiadesWorkerStatus,
  type PleiadesWorkerStatusResult,
} from "../../../app/lib/desktop";
import { isDesktopRuntime } from "../../../app/lib/runtime-env";

const ERROR_KEYS: Record<string, string> = {
  invalid_url: "pleiades_worker.error_invalid_url",
  invalid_code: "pleiades_worker.error_invalid_code",
  invalid_duration: "pleiades_worker.error_generic",
  unsupported_platform: "pleiades_worker.error_unsupported_platform",
  download_failed: "pleiades_worker.error_download",
  download_too_large: "pleiades_worker.error_download",
  manifest_invalid: "pleiades_worker.error_manifest",
  manifest_missing_installer: "pleiades_worker.error_manifest",
  hash_mismatch: "pleiades_worker.error_hash_mismatch",
  install_failed: "pleiades_worker.error_install_failed",
  install_timeout: "pleiades_worker.error_install_timeout",
  spawn_failed: "pleiades_worker.error_install_failed",
  not_running: "pleiades_worker.error_not_running",
  local_api_timeout: "pleiades_worker.error_not_running",
};

export type PleiadesWorkerError = { key: string; vars: Record<string, string> };

/** Map an IPC error (`pleiades_worker_<code> key=value ...`) to a message key and its values. */
export function pleiadesWorkerError(error: unknown): PleiadesWorkerError {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const match = /pleiades_worker_([a-z_]+)((?: [a-z]+=\S+)*)/.exec(message);
  if (!match) return { key: "pleiades_worker.error_generic", vars: {} };
  const vars: Record<string, string> = {};
  for (const pair of match[2].trim().split(" ")) {
    const [name, ...rest] = pair.split("=");
    if (name && rest.length) vars[name] = rest.join("=");
  }
  return { key: ERROR_KEYS[match[1]] ?? "pleiades_worker.error_generic", vars };
}

/** Worker port of the same host, offered as a starting value for the Worker URL. */
export function suggestWorkerUrl(serverUrl: string): string {
  try {
    const url = new URL(serverUrl.trim());
    if (url.protocol !== "https:") return "";
    return `https://${url.hostname}:4001`;
  } catch {
    return "";
  }
}

/**
 * "Pleiades Worker": install the Worker of this machine (user mode, run from
 * here) or get the elevated command for system mode, and see its status.
 * Desktop only. The registration code is typed here, sent once to the main
 * process and never stored in the UI state after the install starts.
 */
export function PleiadesWorkerSection(props: { serverUrl: string }) {
  const desktop = isDesktopRuntime();
  const [workerUrl, setWorkerUrl] = useState("");
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"user" | "system">("user");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PleiadesWorkerError | null>(null);
  const [installed, setInstalled] = useState(false);
  const [command, setCommand] = useState<string | null>(null);
  const [worker, setWorker] = useState<PleiadesWorkerStatusResult | null>(null);

  const refresh = useCallback(async () => {
    try {
      setWorker(await pleiadesWorkerStatus());
    } catch (cause) {
      setError(pleiadesWorkerError(cause));
    }
  }, []);

  useEffect(() => {
    if (desktop) void refresh();
  }, [desktop, refresh]);

  useEffect(() => {
    setWorkerUrl((current) => current || suggestWorkerUrl(props.serverUrl));
  }, [props.serverUrl]);

  if (!desktop) return null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(pleiadesWorkerError(cause));
    } finally {
      setBusy(false);
    }
  };

  const install = () =>
    run(async () => {
      setInstalled(false);
      setCommand(null);
      const submittedCode = code;
      // The code leaves the UI state before the install runs.
      setCode("");
      const result = await pleiadesWorkerInstall({
        serverUrl: workerUrl,
        mode,
        ...(mode === "user" ? { code: submittedCode } : {}),
      });
      if (result.mode === "system") setCommand(result.command);
      else setInstalled(true);
      await refresh();
    });

  const status = worker?.status ?? null;
  const paused = status?.paused === true;
  const models = worker?.models ?? [];

  return (
    <Field>
      <FieldLabel>{t("pleiades_worker.title")}</FieldLabel>
      <FieldDescription>{t("pleiades_worker.desc")}</FieldDescription>

      <FieldLabel htmlFor="pleiades-worker-url">{t("pleiades_worker.url_label")}</FieldLabel>
      <Input
        id="pleiades-worker-url"
        value={workerUrl}
        onChange={(event) => setWorkerUrl(event.currentTarget.value)}
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
      />
      <FieldDescription>{t("pleiades_worker.url_desc")}</FieldDescription>

      <div className="flex gap-2" role="group" aria-label={t("pleiades_worker.mode_label")}>
        <Button
          variant={mode === "user" ? "default" : "outline"}
          size="sm"
          aria-pressed={mode === "user"}
          onClick={() => setMode("user")}
        >
          {t("pleiades_worker.mode_user")}
        </Button>
        <Button
          variant={mode === "system" ? "default" : "outline"}
          size="sm"
          aria-pressed={mode === "system"}
          onClick={() => setMode("system")}
        >
          {t("pleiades_worker.mode_system")}
        </Button>
      </div>
      <FieldDescription>
        {t(mode === "user" ? "pleiades_worker.mode_user_desc" : "pleiades_worker.mode_system_desc")}
      </FieldDescription>

      {mode === "user" ? (
        <>
          <FieldLabel htmlFor="pleiades-worker-code">{t("pleiades_worker.code_label")}</FieldLabel>
          <Input
            id="pleiades-worker-code"
            type="password"
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <FieldDescription>{t("pleiades_worker.code_desc")}</FieldDescription>
        </>
      ) : null}

      <div>
        <Button
          size="sm"
          disabled={busy || !workerUrl.trim() || (mode === "user" && !code.trim())}
          onClick={() => void install()}
        >
          {busy
            ? t("pleiades_worker.installing")
            : t(mode === "user" ? "pleiades_worker.install" : "pleiades_worker.show_command")}
        </Button>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{t(error.key, error.vars)}</AlertDescription>
        </Alert>
      ) : null}
      {installed ? (
        <Alert>
          <AlertDescription>{t("pleiades_worker.installed")}</AlertDescription>
        </Alert>
      ) : null}
      {command ? (
        <Alert>
          <AlertDescription>
            <span>{t("pleiades_worker.system_command_desc")}</span>
            <pre className="mt-2 whitespace-pre-wrap font-mono text-xs" data-testid="pleiades-worker-command">
              {command}
            </pre>
          </AlertDescription>
        </Alert>
      ) : null}

      <FieldLabel>{t("pleiades_worker.status_title")}</FieldLabel>
      {worker?.state === "available" && status ? (
        <div className="grid gap-1 text-sm" data-testid="pleiades-worker-status">
          <span>
            {status.connected === true
              ? t("pleiades_worker.connected")
              : t("pleiades_worker.disconnected")}
          </span>
          <span>{paused ? t("pleiades_worker.paused") : t("pleiades_worker.available")}</span>
          <span>{t("pleiades_worker.models_title")}</span>
          {models.length === 0 ? (
            <span className="text-muted-foreground">{t("pleiades_worker.no_models")}</span>
          ) : (
            <ul className="list-disc pl-5">
              {models.map((model) => (
                <li key={`${model.runtime}:${model.name}`}>
                  {model.name} ({model.runtime})
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            {paused ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void run(async () => { await pleiadesWorkerResume(); await refresh(); })}
              >
                {t("pleiades_worker.resume")}
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void run(async () => { await pleiadesWorkerPause({ duration: "1h" }); await refresh(); })}
              >
                {t("pleiades_worker.pause")}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <FieldDescription>{t("pleiades_worker.not_available")}</FieldDescription>
      )}
      <div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>
          {t("pleiades_worker.refresh")}
        </Button>
      </div>
    </Field>
  );
}
