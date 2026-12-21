/** @jsxImportSource react */
import { BookOpen, Cloud, Settings2, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { t } from "@/i18n";

export type CloudLlmNoticeDialogProps = {
  open: boolean;
  providerName: string;
  modelName: string;
  canOpenProvidersSettings?: boolean;
  onOpenChange: (open: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
  onChangeModel: () => void;
  onOpenProvidersSettings?: () => void;
  onOpenProvidersTour: () => void;
  onOpenOllamaTour: () => void;
};

export function CloudLlmNoticeDialog(props: CloudLlmNoticeDialogProps) {
  const provider = props.providerName.trim() || t("cloud_llm_notice.unknown_provider");
  const model = props.modelName.trim();

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <DialogContent
        data-cloud-llm-notice="open"
        className="w-full gap-5 overflow-hidden border-2 border-amber-6 bg-background p-6 shadow-2xl lg:max-w-xl"
      >
        <div className="-mx-6 -mt-6 border-b border-amber-6/50 bg-gradient-to-br from-amber-3 via-amber-2 to-background px-6 py-5 dark:border-amber-7/40">
          <div className="flex items-start gap-3 pr-10">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-amber-7/60 bg-amber-4/50 text-amber-11 shadow-sm dark:border-amber-7/40 dark:bg-amber-4/20 dark:text-amber-9">
              <TriangleAlert className="size-5" aria-hidden="true" />
            </span>
            <DialogHeader className="min-w-0 gap-1 text-left">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-11 dark:text-amber-9">
                <Cloud className="size-3" aria-hidden="true" />
                {t("cloud_llm_notice.eyebrow")}
              </div>
              <DialogTitle className="text-lg font-semibold leading-snug tracking-[-0.01em] text-foreground">
                {t("cloud_llm_notice.title")}
              </DialogTitle>
              <DialogDescription className="pt-1 text-[13px] leading-relaxed text-foreground/80">
                {model
                  ? t("cloud_llm_notice.body", { provider, model })
                  : t("cloud_llm_notice.body_without_model", { provider })}
              </DialogDescription>
            </DialogHeader>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="rounded-2xl border border-amber-6/50 bg-amber-2/60 p-3 dark:border-amber-7/35 dark:bg-amber-3/20">
            <div className="flex items-start gap-2.5">
              <Cloud className="mt-0.5 size-4 shrink-0 text-amber-11 dark:text-amber-9" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-foreground">
                  {t("cloud_llm_notice.change_model_title")}
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                  {t("cloud_llm_notice.change_model_body")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="mt-2 border-amber-7/50 bg-background/70 text-foreground hover:bg-amber-3/50 dark:border-amber-7/40 dark:hover:bg-amber-4/20"
                  onClick={props.onChangeModel}
                >
                  {t("cloud_llm_notice.change_model_action")}
                </Button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-border/70 bg-muted/20 p-3">
            <div className="flex items-start gap-2.5">
              <Settings2 className="mt-0.5 size-4 shrink-0 text-amber-11 dark:text-amber-9" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-foreground">
                  {t("cloud_llm_notice.providers_title")}
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                  {t("cloud_llm_notice.providers_body")}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {props.canOpenProvidersSettings && props.onOpenProvidersSettings ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={props.onOpenProvidersSettings}
                    >
                      {t("cloud_llm_notice.providers_action")}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={props.onOpenProvidersTour}
                  >
                    <BookOpen className="size-3" aria-hidden="true" />
                    {t("cloud_llm_notice.providers_tour_action")}
                  </Button>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-border/70 bg-muted/20 p-3">
            <div className="flex items-start gap-2.5">
              <BookOpen className="mt-0.5 size-4 shrink-0 text-amber-11 dark:text-amber-9" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-foreground">
                  {t("cloud_llm_notice.ollama_title")}
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                  {t("cloud_llm_notice.ollama_body")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="mt-2"
                  onClick={props.onOpenOllamaTour}
                >
                  <BookOpen className="size-3" aria-hidden="true" />
                  {t("cloud_llm_notice.ollama_action")}
                </Button>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="-mx-6 -mb-6 flex-col-reverse gap-2 rounded-b-4xl border-t border-amber-6/40 bg-amber-2/30 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-amber-7/30 dark:bg-amber-2/20">
          <span className="text-[11px] leading-snug text-muted-foreground sm:max-w-[48%]">
            {t("cloud_llm_notice.once_hint")}
          </span>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            <Button type="button" variant="outline" size="sm" onClick={props.onCancel}>
              {t("cloud_llm_notice.cancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-amber-9 text-[#3a2206] hover:bg-amber-10"
              onClick={props.onConfirm}
            >
              {t("cloud_llm_notice.confirm")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
