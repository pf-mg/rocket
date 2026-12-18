/** @jsxImportSource react */
import { useMemo, useState } from "react";
import { Check, Copy, LoaderCircle, Save, Send } from "lucide-react";

import { saveTextFile } from "@/app/lib/save-text-file";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/sonner";
import { t, currentLocale } from "@/i18n";
import { usePlatform } from "../../kernel/platform";
import {
  buildFeedbackReport,
  feedbackReportToJson,
  feedbackReportToMarkdown,
  MAX_FEEDBACK_MESSAGE_LENGTH,
  readFeedbackEndpoint,
  sendFeedbackReport,
  type FeedbackKind,
} from "./feedback-report";

type HelpFeedbackDialogProps = {
  open: boolean;
  onClose: () => void;
};

const KIND_OPTIONS: FeedbackKind[] = ["problem", "idea", "question"];

function currentAppVersion(): string {
  return String(import.meta.env.VITE_OPENWORK_APP_VERSION ?? "dev");
}

export function HelpFeedbackDialog({ open, onClose }: HelpFeedbackDialogProps) {
  const platform = usePlatform();
  const [kind, setKind] = useState<FeedbackKind>("problem");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);

  const endpoint = readFeedbackEndpoint();
  const environment = useMemo(() => ({
    appVersion: currentAppVersion(),
    locale: currentLocale(),
    platform: platform.platform,
    os: platform.os ?? "unknown",
    online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
  }), [platform.os, platform.platform]);

  const report = useMemo(() => buildFeedbackReport({
    kind,
    message,
    contact,
    environment: includeDiagnostics
      ? environment
      : { ...environment, appVersion: "", platform: "", os: "" },
  }), [contact, environment, includeDiagnostics, kind, message]);

  const preview = useMemo(() => feedbackReportToJson(report), [report]);
  const canSubmit = message.trim().length > 0 && !sending;

  const resetAndClose = () => {
    if (sending) return;
    setCopied(false);
    onClose();
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(feedbackReportToMarkdown(report));
      setCopied(true);
      toast.success(t("help.feedback_copy_success"));
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("help.feedback_copy_error"));
    }
  };

  const saveReport = async () => {
    try {
      const saved = await saveTextFile({
        filename: "rocket-feedback.md",
        content: feedbackReportToMarkdown(report),
        mimeType: "text/markdown;charset=utf-8",
        title: t("help.feedback_save_md"),
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (saved) toast.success(t("help.feedback_saved"));
    } catch {
      toast.error(t("help.feedback_save_error"));
    }
  };

  const sendReport = async () => {
    if (!canSubmit) return;
    if (!endpoint) {
      toast.error(t("help.feedback_send_unavailable"));
      return;
    }
    setSending(true);
    const result = await sendFeedbackReport(report, endpoint);
    setSending(false);
    if (result.ok) {
      toast.success(t("help.feedback_sent"));
      setMessage("");
      setContact("");
      setKind("problem");
      onClose();
      return;
    }
    if (result.error === "offline") {
      toast.error(t("help.feedback_offline"));
      return;
    }
    toast.error(t("help.feedback_send_error"));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) resetAndClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("help.feedback_title")}</DialogTitle>
          <DialogDescription>{t("help.feedback_desc")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <div className="mb-1.5 text-xs font-medium text-foreground">{t("help.feedback_kind")}</div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("help.feedback_kind")}>
              {KIND_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={kind === option}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                    kind === option
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                  onClick={() => setKind(option)}
                >
                  {t(`help.feedback_kind_${option}`)}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-foreground">{t("help.feedback_message")}</span>
            <Textarea
              value={message}
              onChange={(event) => setMessage(event.currentTarget.value.slice(0, MAX_FEEDBACK_MESSAGE_LENGTH))}
              placeholder={t("help.feedback_message_placeholder")}
              rows={6}
              maxLength={MAX_FEEDBACK_MESSAGE_LENGTH}
              autoFocus
            />
          </label>

          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-foreground">
              {t("help.feedback_contact")} <span className="font-normal text-muted-foreground">({t("help.feedback_optional")})</span>
            </span>
            <Input
              value={contact}
              onChange={(event) => setContact(event.currentTarget.value)}
              placeholder={t("help.feedback_contact_placeholder")}
              maxLength={200}
            />
          </label>

          <label className="flex items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={includeDiagnostics}
              onChange={(event) => setIncludeDiagnostics(event.currentTarget.checked)}
            />
            <span>{t("help.feedback_diagnostics")}</span>
          </label>

          <details className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
            <summary className="cursor-pointer font-medium text-foreground">
              {t("help.feedback_diagnostics_preview")}
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-muted-foreground">
              {preview}
            </pre>
          </details>
        </div>

        <DialogFooter className="flex-wrap">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void copyReport()} disabled={!message.trim()}>
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {t("help.feedback_copy")}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void saveReport()} disabled={!message.trim()}>
              <Save className="size-3.5" />
              {t("help.feedback_save_md")}
            </Button>
          </div>
          <div className="flex items-center gap-2">
            {endpoint ? (
              <Button type="button" size="sm" onClick={() => void sendReport()} disabled={!canSubmit}>
                {sending ? <LoaderCircle className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                {t("help.feedback_send")}
              </Button>
            ) : (
              <span className="text-[11px] text-muted-foreground">{t("help.feedback_send_unavailable")}</span>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
