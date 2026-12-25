/** @jsxImportSource react */
import * as React from "react";

import { sanitizeDiagnosticString } from "@/app/lib/diagnostic-sanitizer";
import { openworkServerInfo, revealDesktopItemInDir } from "@/app/lib/desktop";
import { getOpenWorkDeployment } from "@/app/lib/openwork-deployment";
import { redactTokenLikeText } from "@/app/utils";
import { t } from "@/i18n";

const APP_VERSION = String(import.meta.env.VITE_OPENWORK_APP_VERSION ?? "").trim();

export type CrashDetails = {
  message: string;
  stack: string;
};

export type CrashContext = {
  version: string;
  deployment: string;
};

type AppErrorBoundaryState = {
  crash: CrashDetails | null;
};

/** The report is meant to be pasted elsewhere, so credentials never reach it. */
function redactCrashText(value: string): string {
  return sanitizeDiagnosticString(redactTokenLikeText(value))
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/(:\/\/)[^\s/@:]+:[^\s/@]+@/g, "$1[redacted]@");
}

/** React hands the boundary whatever was thrown; only Error carries a stack. */
export function describeCrash(thrown: unknown): CrashDetails {
  try {
    if (thrown instanceof Error) {
      return {
        message: redactCrashText(thrown.message),
        stack: redactCrashText(thrown.stack ?? ""),
      };
    }
    return { message: redactCrashText(String(thrown)), stack: "" };
  } catch {
    // A thrown value that cannot be read must not crash the recovery screen.
    return { message: "Unknown error", stack: "" };
  }
}

export function buildCrashReport(crash: CrashDetails, context: CrashContext): string {
  const header = `Rocket ${context.version} (${context.deployment})`;
  return [header, crash.message, crash.stack].filter((part) => part.length > 0).join("\n\n");
}

/** Only the desktop app has a log file; elsewhere the action stays hidden. */
async function resolveLogFilePath(): Promise<string | null> {
  try {
    return (await openworkServerInfo()).logFilePath ?? null;
  } catch {
    return null;
  }
}

function RecoveryScreen({ crash }: { crash: CrashDetails }) {
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [logFilePath, setLogFilePath] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void resolveLogFilePath().then((path) => {
      if (!cancelled) setLogFilePath(path);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const copy = async () => {
    setCopied(false);
    setProblem(null);
    try {
      await navigator.clipboard.writeText(
        buildCrashReport(crash, { version: APP_VERSION, deployment: getOpenWorkDeployment() }),
      );
      setCopied(true);
    } catch {
      setProblem(t("app_crash.copy_failed"));
    }
  };

  const openLogs = async (path: string) => {
    setProblem(null);
    try {
      await revealDesktopItemInDir(path);
    } catch {
      setProblem(t("app_crash.logs_failed"));
    }
  };

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-background p-6" role="alert">
      <div className="flex w-full max-w-lg flex-col gap-4 text-sm">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold text-foreground">{t("app_crash.title")}</h1>
          <p className="text-muted-foreground">{t("app_crash.description")}</p>
        </div>

        <button
          type="button"
          className="w-fit rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground"
          onClick={() => window.location.reload()}
        >
          {t("app_crash.reload")}
        </button>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            aria-expanded={detailsOpen}
            className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setDetailsOpen(!detailsOpen)}
          >
            <span aria-hidden="true" className={detailsOpen ? "inline-block rotate-90" : "inline-block"}>›</span>
            {t("app_crash.details")}
          </button>
          {detailsOpen ? (
            <div className="flex flex-col gap-2 rounded-lg bg-muted p-3 text-xs">
              <p className="break-words font-medium text-foreground">{crash.message}</p>
              {crash.stack ? (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-muted-foreground">{crash.stack}</pre>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-md border border-border px-3 py-1.5 font-medium text-foreground"
                  onClick={() => void copy()}
                >
                  {copied ? t("app_crash.copied") : t("app_crash.copy")}
                </button>
                {logFilePath ? (
                  <button
                    type="button"
                    className="rounded-md border border-border px-3 py-1.5 font-medium text-foreground"
                    onClick={() => void openLogs(logFilePath)}
                  >
                    {t("app_crash.open_logs")}
                  </button>
                ) : null}
              </div>
              {problem ? <p role="status" className="text-muted-foreground">{problem}</p> : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Last-resort boundary around the whole application. React unmounts the entire
 * tree when a render throws, which would otherwise leave a blank window.
 *
 * It sits above every provider in index.react.tsx, so it must not read any
 * React context. The report is only copied by the person, never sent.
 */
export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { crash: null };

  static getDerivedStateFromError(thrown: unknown): AppErrorBoundaryState {
    return { crash: describeCrash(thrown) };
  }

  componentDidCatch(_error: unknown, info: React.ErrorInfo) {
    console.error("[app] render failed", this.state.crash?.message, info.componentStack);
  }

  render() {
    const { crash } = this.state;
    if (!crash) return this.props.children;
    return <RecoveryScreen crash={crash} />;
  }
}
