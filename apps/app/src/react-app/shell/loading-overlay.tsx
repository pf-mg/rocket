/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { t } from "@/i18n";
import type { RecoveryActionResult, RecoveryRelease } from "@/app/lib/desktop";
import type { DenAppVersionMetadata, DenDesktopConfig } from "@/app/lib/den";
import { readFreshDenAppVersionMetadata } from "@/app/lib/version-gate";
import { useDesktopConfig } from "@/react-app/domains/cloud/desktop-config-provider";
import { bootOverlayCanHide, useBootState, useBootOverlayVisible } from "./boot-state";
import { useCloudWorkspaceStatus } from "./cloud-workspace-overlay";
import { shouldSuppressBootOverlayForGateway } from "./cloud-workspace-status";
import { OwDotTicker } from "./dot-ticker";

async function loadRecoveryPolicy(
  refreshDesktopConfig: () => Promise<DenDesktopConfig>,
): Promise<{ metadata: DenAppVersionMetadata; policy: DenDesktopConfig } | null> {
  const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 10_000));
  return Promise.race([
    Promise.all([readFreshDenAppVersionMetadata(), refreshDesktopConfig()])
      .then(([metadata, policy]) => ({ metadata, policy }))
      .catch(() => null),
    timeout,
  ]);
}

/**
 * Quiet, opaque boot overlay. Solid surface fill so nothing bleeds through.
 * A minimal typographic beat plus a small dot ticker. Fades once both the
 * boot hook and the first route load are ready.
 */
export function LoadingOverlay() {
  const visible = useBootOverlayVisible();
  const { phase, routeReady, message, error } = useBootState();
  const cloudWorkspace = useCloudWorkspaceStatus();
  const suppressForGateway = shouldSuppressBootOverlayForGateway({
    gatewayMode: cloudWorkspace.gatewayMode,
    signedIn: cloudWorkspace.visible,
    variant: cloudWorkspace.viewModel.variant,
  });
  const { config: desktopPolicy, refreshFresh: refreshDesktopPolicy } = useDesktopConfig();
  const [releases, setReleases] = useState<RecoveryRelease[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [actionState, setActionState] = useState<string | null>(null);
  const [configError, setConfigError] = useState<{ file: string; details: string[]; owned: boolean } | null>(null);

  useEffect(() => {
    if (!error) {
      setConfigError(null);
      return;
    }
    let cancelled = false;
    const diagnose = window.__OPENWORK_ELECTRON__?.engineConfig?.diagnose;
    if (!diagnose) return;
    void diagnose(error)
      .then((result) => {
        if (!cancelled) setConfigError(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [error]);

  const runConfigAction = async (
    action: ((output: string) => Promise<{ ok: boolean; backup?: string; reason?: string }>) | undefined,
    success: string,
  ) => {
    if (!action || !error) return;
    try {
      const result = await action(error);
      setActionState(result.ok ? success : result.reason ?? "Não foi possível concluir a ação.");
    } catch {
      setActionState("Não foi possível concluir a ação.");
    }
  };

  useEffect(() => {
    if (!error) return;
    let cancelled = false;
    const bridge = window.__OPENWORK_ELECTRON__?.recovery;
    if (!bridge?.list) return;
    const cachedPolicy = {
      versions: [],
      minimumVersion: "0.0.0",
      ...(Array.isArray(desktopPolicy.allowedDesktopVersions)
        ? { allowedVersions: desktopPolicy.allowedDesktopVersions }
        : {}),
    };
    void bridge.list(cachedPolicy)
      .then((result) => {
        if (!cancelled && result.ok) setReleases(result.releases);
      })
      .catch(() => undefined);
    if (window.__openworkRecoveryControl) {
      return () => {
        cancelled = true;
      };
    }
    void loadRecoveryPolicy(refreshDesktopPolicy)
      .then((fresh) => fresh ? bridge.list?.({
        versions: fresh.metadata.publishedDesktopVersions,
        minimumVersion: fresh.metadata.minAppVersion,
        ...(Array.isArray(fresh.policy.allowedDesktopVersions)
          ? { allowedVersions: fresh.policy.allowedDesktopVersions }
          : {}),
      }) : null)
      .then((result) => {
        if (!cancelled && result?.ok) setReleases(result.releases);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [desktopPolicy, error, refreshDesktopPolicy]);

  const runRecovery = async (action: (() => Promise<RecoveryActionResult>) | undefined) => {
    if (!action) return;
    setActionState("Preparing verified recovery…");
    try {
      const result = await action();
      setActionState(result.ok
        ? result.message ?? "Recovery is ready."
        : result.reason ?? "Recovery could not be started. Please retry.");
    } catch {
      setActionState("Recovery could not be started. Please retry.");
    }
  };

  const useRelease = window.__OPENWORK_ELECTRON__?.recovery?.use;

  if (!visible || (suppressForGateway && !error)) return null;

  const fading = bootOverlayCanHide(phase, routeReady);

  return (
    <div
      className={`pointer-events-auto fixed inset-0 z-[1000] flex items-center justify-center bg-dls-surface transition-opacity duration-[160ms] ${
        fading ? "opacity-0" : "opacity-100"
      }`}
      aria-live="polite"
      aria-busy={!fading}
      role="status"
    >
      <div className="flex w-full max-w-[320px] flex-col items-center gap-4 px-6 text-center">
        {error ? (
          <div className="flex w-full flex-col gap-3 text-[12px] leading-5">
            <div className="text-base font-medium text-dls-primary">Rocket não conseguiu iniciar</div>
            {configError ? (
              <div className="flex flex-col gap-2 text-left">
                <div className="text-dls-secondary">Há um erro de configuração neste arquivo:</div>
                <div className="break-all rounded-md border border-dls-border px-3 py-2 font-mono text-dls-primary">
                  {configError.file}
                </div>
                {configError.details.length > 0 ? (
                  <pre className="whitespace-pre-wrap break-words rounded-md border border-dls-border px-3 py-2 font-mono text-dls-secondary">
                    {configError.details.join("\n")}
                  </pre>
                ) : null}
                {configError.owned ? (
                  <>
                    <button
                      type="button"
                      className="rounded-md bg-dls-accent px-3 py-2 font-medium text-dls-accent-foreground"
                      onClick={() => void runConfigAction(window.__OPENWORK_ELECTRON__?.engineConfig?.openFile, "Arquivo aberto.")}
                    >
                      Abrir arquivo
                    </button>
                    <button
                      type="button"
                      className="rounded-md border border-dls-border px-3 py-2 font-medium text-dls-primary"
                      onClick={() => void runConfigAction(
                        window.__OPENWORK_ELECTRON__?.engineConfig?.restoreDefault,
                        "Configuração restaurada. Reinicie o Rocket.",
                      )}
                    >
                      Restaurar configuração padrão
                    </button>
                  </>
                ) : null}
              </div>
            ) : (
              <div className="text-dls-secondary">Volte para uma versão que funcione neste computador.</div>
            )}
            <button
              type="button"
              disabled={!releases.some((release) => release.marking === "previous")}
              className="rounded-md border border-dls-border px-3 py-2 font-medium text-dls-primary disabled:opacity-50"
              onClick={() => void runRecovery(window.__OPENWORK_ELECTRON__?.recovery?.restorePrevious)}
            >
              Restaurar versão anterior
            </button>
            <button
              type="button"
              className="rounded-md border border-dls-border px-3 py-2 font-medium text-dls-primary"
              onClick={() => setShowPicker((value) => !value)}
            >
              Escolher outra versão
            </button>
            {showPicker ? (
              <div className="flex flex-col gap-2">
                {releases.map((release) => (
                  <div key={release.id} className="flex items-center gap-2">
                    {release.marking === "current" ? (
                      <div className="flex-1 rounded-md border border-dls-border px-3 py-2 text-left text-dls-secondary">
                        {release.version}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="flex-1 rounded-md border border-dls-border px-3 py-2 text-left text-dls-primary"
                        onClick={() => void runRecovery(
                          useRelease
                            ? () => useRelease(release.id)
                            : undefined,
                        )}
                      >
                        Use {release.version}
                      </button>
                    )}
                    {release.marking ? <span className="text-dls-secondary">{release.marking}</span> : null}
                  </div>
                ))}
              </div>
            ) : null}
            {actionState ? <div className="text-dls-secondary">{actionState}</div> : null}
            <details className="text-left text-dls-secondary">
              <summary className="cursor-pointer">Detalhes técnicos</summary>
              <div className="mt-2 break-words">{error}</div>
            </details>
          </div>
        ) : (
          <>
            <OwDotTicker size="md" />
            <div className="text-[12px] leading-5 text-dls-secondary">
              {message || t("boot.preparing_workspace")}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
