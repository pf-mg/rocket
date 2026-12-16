/** @jsxImportSource react */
import { useEffect, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/i18n";
import { getPleiadesTlsSettings, setPleiadesTlsSettings } from "../../../app/lib/desktop";
import { isDesktopRuntime } from "../../../app/lib/runtime-env";

const ERROR_KEYS: Record<string, string> = {
  pleiades_tls_private_key: "pleiades.extra_root_error_private_key",
  pleiades_tls_not_certificate: "pleiades.extra_root_error_not_certificate",
  pleiades_tls_invalid_certificate: "pleiades.extra_root_error_invalid",
  pleiades_tls_too_large: "pleiades.extra_root_error_too_large",
  pleiades_tls_too_many: "pleiades.extra_root_error_too_many",
  pleiades_tls_server_required: "pleiades.extra_root_error_server_required",
};

export function extraRootErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  for (const [code, key] of Object.entries(ERROR_KEYS)) {
    if (message.includes(code)) return key;
  }
  return "pleiades.extra_root_error_generic";
}

/**
 * "Extra trusted root (PEM)": desktop only. The certificate is trusted for the
 * Pleiades server host and passed to Node child processes; private keys are
 * rejected by the desktop process.
 */
export function PleiadesExtraRoot(props: { serverUrl: string }) {
  const [pem, setPem] = useState("");
  const [savedUrl, setSavedUrl] = useState("");
  const [status, setStatus] = useState<"idle" | "saved" | "error">("idle");
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const desktop = isDesktopRuntime();

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void getPleiadesTlsSettings()
      .then((settings) => {
        if (!active) return;
        setPem(settings.extraRootPem);
        setSavedUrl(settings.serverUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [desktop]);

  if (!desktop) return null;

  const save = async () => {
    setStatus("idle");
    setErrorKey(null);
    try {
      const next = await setPleiadesTlsSettings({
        serverUrl: props.serverUrl.trim() || savedUrl,
        extraRootPem: pem,
      });
      setPem(next.extraRootPem);
      setSavedUrl(next.serverUrl);
      setStatus("saved");
    } catch (error) {
      setErrorKey(extraRootErrorKey(error));
      setStatus("error");
    }
  };

  return (
    <Field>
      <FieldLabel htmlFor="pleiades-extra-root">{t("pleiades.extra_root_label")}</FieldLabel>
      <Textarea
        id="pleiades-extra-root"
        value={pem}
        onChange={(event) => {
          setPem(event.currentTarget.value);
          setStatus("idle");
        }}
        placeholder="-----BEGIN CERTIFICATE-----"
        rows={5}
        spellCheck={false}
        autoComplete="off"
        className="font-mono text-xs"
      />
      <FieldDescription>{t("pleiades.extra_root_desc")}</FieldDescription>
      {status === "error" && errorKey ? (
        <Alert variant="destructive">
          <AlertDescription>{t(errorKey)}</AlertDescription>
        </Alert>
      ) : null}
      {status === "saved" ? (
        <Alert>
          <AlertDescription>{t("pleiades.extra_root_saved")}</AlertDescription>
        </Alert>
      ) : null}
      <div>
        <Button variant="outline" size="sm" onClick={() => void save()}>
          {t("pleiades.extra_root_save")}
        </Button>
      </div>
    </Field>
  );
}
