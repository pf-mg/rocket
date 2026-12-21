/** @jsxImportSource react */
import { useEffect, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";

export type PleiadesCertificateError = { host: string; reason: string };

const REASON_KEYS: Record<string, string> = {
  ERR_CERT_AUTHORITY_INVALID: "pleiades.cert_error_reason_authority",
  ERR_CERT_DATE_INVALID: "pleiades.cert_error_reason_date",
  ERR_CERT_COMMON_NAME_INVALID: "pleiades.cert_error_reason_name",
  ERR_CERT_REVOKED: "pleiades.cert_error_reason_revoked",
};

/** Human text for a Chromium certificate error code; the code itself is always shown too. */
export function pleiadesCertificateReasonKey(reason: string): string {
  return REASON_KEYS[reason] ?? "pleiades.cert_error_reason_generic";
}

/**
 * Final certificate error for the Pleiades host: shows the
 * host and the reason. There is deliberately no "continue anyway" action.
 */
export function PleiadesCertificateErrorView(props: {
  error: PleiadesCertificateError;
  onDismiss: () => void;
}) {
  const { host, reason } = props.error;
  return (
    <Alert variant="destructive" role="alert" data-testid="pleiades-certificate-error">
      <AlertTitle>{t("pleiades.cert_error_title")}</AlertTitle>
      <AlertDescription>
        <p>{t("pleiades.cert_error_body").replace("{host}", host)}</p>
        <p>
          {t("pleiades.cert_error_reason_label")} {t(pleiadesCertificateReasonKey(reason))} ({reason})
        </p>
        <p>{t("pleiades.cert_error_hint")}</p>
        <Button variant="outline" size="sm" onClick={props.onDismiss}>
          {t("pleiades.cert_error_dismiss")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** Desktop only: listens for the final certificate error sent by the main process. */
export function PleiadesCertificateErrorBridge() {
  const [error, setError] = useState<PleiadesCertificateError | null>(null);

  useEffect(() => {
    const bridge = typeof window === "undefined" ? undefined : window.__OPENWORK_ELECTRON__?.pleiadesTls;
    if (!bridge) return;
    let active = true;
    void bridge
      .getLastError?.()
      .then((last) => {
        if (active && last) setError(last);
      })
      .catch(() => {});
    const unsubscribe = bridge.onError?.((next) => setError(next));
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  if (!error) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 max-w-md">
      <PleiadesCertificateErrorView
        error={error}
        onDismiss={() => {
          setError(null);
          void window.__OPENWORK_ELECTRON__?.pleiadesTls?.dismissError?.();
        }}
      />
    </div>
  );
}
