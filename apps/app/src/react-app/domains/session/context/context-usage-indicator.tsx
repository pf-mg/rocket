/** @jsxImportSource react */
import { useState } from "react";
import { Gauge, Loader2, Minimize2, RefreshCw, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { currentLocale, t } from "@/i18n";
import { describeContextStatus } from "./context-usage";

export type ContextUsageControls = {
  usedTokens: number | null;
  limitTokens: number | null;
  compacted: boolean;
  /** Ollama drops what does not fit without an error, so its count can be low. */
  local: boolean;
  canCompact: boolean;
  compacting: boolean;
  onCompact: () => void | Promise<void>;
  /** Present when a 32K variant of the selected Ollama model can be created. */
  onCreateVariant?: () => void | Promise<void>;
  creatingVariant: boolean;
  onOpen?: () => void;
  /** Present for Ollama models: opens the model to read its current context. */
  onRefresh?: () => void | Promise<void>;
  refreshing: boolean;
};

type ContextUsageIndicatorProps = ContextUsageControls & {
  /** Compacting sends the conversation to the model, so it follows the send gates. */
  sendBlocked: boolean;
  runSend: (action: () => void | Promise<void>) => void;
};

export function ContextUsageIndicator(props: ContextUsageIndicatorProps) {
  const [open, setOpen] = useState(false);
  const { percent, tooSmall, nearlyFull } = describeContextStatus(props.usedTokens, props.limitTokens);
  if (!props.local && props.usedTokens === null && props.limitTokens === null && !props.canCompact) return null;

  const format = (value: number) => value.toLocaleString(currentLocale());
  const warning = tooSmall || nearlyFull;
  const summary = props.compacting
    ? t("context.compacting")
    : percent !== null
      ? t("context.percent_used", { percent })
      : t("context.title");

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) props.onOpen?.();
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            data-context-usage
            aria-label={warning ? `${summary}. ${t(tooSmall ? "context.too_small_title" : "context.nearly_full")}` : summary}
            title={summary}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-xs tabular-nums transition-colors hover:bg-gray-3 focus-visible:ring-2 focus-visible:outline-none",
              warning ? "text-amber-11" : "text-gray-10",
            )}
          />
        }
      >
        {props.compacting || props.creatingVariant
          ? <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          : tooSmall
            ? <TriangleAlert size={13} aria-hidden="true" />
            : <Gauge size={13} aria-hidden="true" />}
        {percent !== null ? <span>{percent}%</span> : null}
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 gap-3">
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>{t("context.title")}</PopoverTitle>
          {props.local ? (
            <Button
              variant="ghost"
              size="sm"
              title={t("context.refresh_desc")}
              disabled={!props.onRefresh || props.refreshing || props.compacting || props.creatingVariant}
              onClick={() => void props.onRefresh?.()}
            >
              <RefreshCw className={cn("size-3.5", props.refreshing && "animate-spin")} aria-hidden="true" />
              {t(props.refreshing ? "context.refreshing" : "context.refresh")}
            </Button>
          ) : null}
        </div>
        <div className="flex flex-col gap-2">
          <p className="tabular-nums">
            {props.usedTokens !== null && props.limitTokens !== null
              ? t("context.used_of_limit", { used: format(props.usedTokens), limit: format(props.limitTokens) })
              : props.usedTokens !== null
                ? t("context.used_only", { used: format(props.usedTokens) })
                : props.limitTokens !== null
                  ? t("context.limit_only", { limit: format(props.limitTokens) })
                  : t("context.not_measured")}
          </p>
          {percent !== null ? (
            <div
              role="progressbar"
              aria-label={t("context.title")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-1.5 overflow-hidden rounded-full bg-gray-4"
            >
              <div className={cn("h-full rounded-full", warning ? "bg-amber-9" : "bg-gray-9")} style={{ width: `${percent}%` }} />
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {props.compacted
              ? t("context.updates_after_compaction")
              : props.limitTokens === null && (props.local || props.usedTokens !== null)
                ? t(props.local ? "context.limit_unknown_ollama" : "context.limit_unknown")
                : t("context.includes_tools")}
          </p>
        </div>

        {tooSmall ? (
          <div className="flex flex-col gap-2 rounded-xl border border-amber-6 bg-amber-2 p-3 text-xs">
            <p className="font-medium text-amber-11">{t("context.too_small_title")}</p>
            <p>{t(props.local ? "context.too_small_ollama" : "context.too_small_desc")}</p>
            {props.onCreateVariant ? (
              <>
                <p>{t("context.variant_desc")}</p>
                <Button
                  size="sm"
                  disabled={props.creatingVariant || props.compacting || props.refreshing}
                  onClick={() => void props.onCreateVariant?.()}
                >
                  {props.creatingVariant ? <Loader2 className="size-4 animate-spin" /> : null}
                  {t(props.creatingVariant ? "context.creating_variant" : "context.create_variant")}
                </Button>
              </>
            ) : null}
          </div>
        ) : nearlyFull ? (
          <p className="text-xs text-amber-11">{t("context.nearly_full")}</p>
        ) : null}

        <Button
          variant="outline"
          size="sm"
          disabled={!props.canCompact || props.compacting || props.creatingVariant || props.sendBlocked}
          onClick={() => {
            setOpen(false);
            props.runSend(props.onCompact);
          }}
        >
          {props.compacting ? <Loader2 className="size-4 animate-spin" /> : <Minimize2 className="size-4" />}
          {t(props.compacting ? "context.compacting" : "context.compact")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("context.compact_desc")}</p>
      </PopoverContent>
    </Popover>
  );
}
