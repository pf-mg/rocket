/** @jsxImportSource react */
import { currentLanguageTag } from "@/i18n";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pause, Play, RefreshCw } from "lucide-react";

import type {
  OpenworkRagConfig,
  OpenworkRagStatus,
  OpenworkServerClient,
} from "@/app/lib/openwork-server";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type WorkspaceRagStatusProps = {
  client: OpenworkServerClient | null;
  workspaceId: string;
  disabled?: boolean;
};

function formatLastIndexed(value: number | null): string {
  if (!value) return "ainda não indexado";
  try {
    return new Intl.DateTimeFormat(currentLanguageTag(), {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString(currentLanguageTag());
  }
}

function stateLabel(status: OpenworkRagStatus): string {
  switch (status.state) {
    case "syncing":
      return status.percent !== null ? `Indexando ${status.percent}%` : "Analisando arquivos…";
    case "up_to_date":
      return "Base de conhecimento atualizada";
    case "paused":
      return "Indexação pausada";
    case "error":
      return "Erro na indexação";
    case "disabled":
      return "RAG desabilitado neste workspace";
    default:
      return "Aguardando indexação";
  }
}

function ringColor(status: OpenworkRagStatus): string {
  if (status.state === "error") return "text-red-500";
  if (status.state === "paused") return "text-amber-500";
  if (status.state === "syncing") return "text-sky-500";
  if (status.state === "up_to_date") return "text-emerald-500";
  return "text-muted-foreground/50";
}

function RagRing({ status, size = 16 }: { status: OpenworkRagStatus; size?: number }) {
  const stroke = 2;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const percent = status.state === "syncing" ? status.percent : status.state === "up_to_date" ? 100 : 0;
  const dash = percent === null || percent === undefined ? circumference * 0.35 : circumference * (Math.max(0, Math.min(100, percent)) / 100);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn("shrink-0", ringColor(status), status.state === "syncing" && "animate-spin")}
      aria-hidden="true"
      data-rag-state={status.state}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.22}
        strokeWidth={stroke}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${dash} ${circumference}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}

export function WorkspaceRagStatus({ client, workspaceId, disabled }: WorkspaceRagStatusProps) {
  const [status, setStatus] = useState<OpenworkRagStatus | null>(null);
  const [config, setConfig] = useState<OpenworkRagConfig | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [draft, setDraft] = useState<OpenworkRagConfig | null>(null);

  const load = useCallback(async () => {
    if (!client || !workspaceId) return;
    try {
      const result = await client.getRagConfig(workspaceId);
      setStatus(result.status);
      setConfig(result.config);
    } catch {
      // A server without RAG or a remote workspace simply shows no indicator.
      setStatus(null);
    }
  }, [client, workspaceId]);

  useEffect(() => {
    setStatus(null);
    setConfig(null);
    setDraft(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!client || !workspaceId || !status) return undefined;
    const active = status.state === "syncing" || status.state === "idle";
    const interval = window.setInterval(() => {
      void client
        .getRagStatus(workspaceId)
        .then((result) => setStatus(result.status))
        .catch(() => undefined);
    }, active ? 1500 : 15000);
    return () => window.clearInterval(interval);
  }, [client, workspaceId, status?.state]);

  const runAction = useCallback(async (action: "toggle" | "pause" | "resume" | "reindex" | "save") => {
    if (!client || !workspaceId || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "pause") {
        setStatus((await client.ragPause(workspaceId)).status);
      } else if (action === "resume") {
        setStatus((await client.ragResume(workspaceId)).status);
      } else if (action === "reindex") {
        setStatus((await client.ragReindex(workspaceId)).status);
      } else if (action === "toggle" && config) {
        const next = { ...config, enabled: !config.enabled };
        const result = await client.updateRagConfig(workspaceId, { config: next });
        setConfig(result.config);
        setDraft(null);
        setStatus(result.status);
      } else if (action === "save" && draft) {
        const result = await client.updateRagConfig(workspaceId, { config: draft, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) });
        setConfig(result.config);
        setDraft(null);
        setApiKey("");
        setStatus(result.status);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao atualizar o RAG");
    } finally {
      setBusy(false);
    }
  }, [apiKey, busy, client, config, draft, workspaceId]);

  const activeDraft = draft ?? config;
  const label = useMemo(() => (status ? stateLabel(status) : ""), [status]);
  if (!client || !status || disabled) return null;

  const isEnabled = status.enabled;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setDraft(config);
          setError(null);
          void load();
        }
      }}
    >
      <Tooltip>
        <PopoverTrigger
          render={
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className={cn(
                    "inline-flex size-5 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring mac:titlebar-no-drag",
                    !isEnabled && "opacity-60",
                  )}
                  aria-label={label}
                  data-rag-status-trigger={workspaceId}
                >
                  <RagRing status={status} />
                </button>
              }
            />
          }
        />
        <TooltipContent side="bottom" sideOffset={6}>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent align="start" side="bottom" className="w-80 gap-3 p-4" data-rag-popover>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold">Base de conhecimento (RAG)</div>
            <div className="mt-0.5 text-xs text-muted-foreground">{label}</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={activeDraft?.enabled ?? false}
            disabled={busy || !config}
            onClick={() => {
              if (!draft && config) {
                const next = { ...config, enabled: !config.enabled };
                setBusy(true);
                setError(null);
                void client
                  .updateRagConfig(workspaceId, { config: next })
                  .then((result) => {
                    setConfig(result.config);
                    setDraft(null);
                    setStatus(result.status);
                  })
                  .catch((cause) => setError(cause instanceof Error ? cause.message : "Falha ao atualizar o RAG"))
                  .finally(() => setBusy(false));
              } else {
                setDraft((current) => current ? { ...current, enabled: !current.enabled } : current);
              }
            }}
            className={cn(
              "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
              activeDraft?.enabled ? "border-sky-500 bg-sky-500" : "border-border bg-muted",
            )}
            aria-label="Ativar RAG neste workspace"
          >
            <span
              className={cn(
                "absolute left-0 top-0.5 size-3.5 rounded-full bg-white shadow transition-transform",
                activeDraft?.enabled ? "translate-x-4.5" : "translate-x-0.5",
              )}
            />
          </button>
        </div>

        {status.state !== "disabled" ? (
          <div className="space-y-1 rounded-xl border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <div>
              {status.completedFiles} de {status.totalFiles} arquivos · {status.chunks} trechos
              {status.failedFiles > 0 ? ` · ${status.failedFiles} erro(s)` : ""}
              {status.skippedFiles > 0 ? ` · ${status.skippedFiles} ignorado(s)` : ""}
            </div>
            <div>Modelo: {status.model}</div>
            <div>Atualizado em: {formatLastIndexed(status.lastIndexedAt)}</div>
            {status.stage ? <div className="truncate">Estágio: {status.stage}</div> : null}
            {status.lastError ? <div className="break-words text-red-600 dark:text-red-400">{status.lastError}</div> : null}
          </div>
        ) : null}

        {activeDraft ? (
          <div className="grid gap-2 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Trechos (top-K)</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={activeDraft.retrieval.topK}
                  onChange={(event) => setDraft({
                    ...activeDraft,
                    retrieval: { ...activeDraft.retrieval, topK: Number(event.target.value) || 1 },
                  })}
                  className="h-7 w-full rounded-lg border border-border bg-background px-2 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Chunk (tokens)</span>
                <input
                  type="number"
                  min={32}
                  max={2048}
                  value={activeDraft.chunking.targetTokens}
                  onChange={(event) => setDraft({
                    ...activeDraft,
                    chunking: { ...activeDraft.chunking, targetTokens: Number(event.target.value) || 32 },
                  })}
                  className="h-7 w-full rounded-lg border border-border bg-background px-2 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Overlap</span>
                <input
                  type="number"
                  min={0}
                  max={512}
                  value={activeDraft.chunking.overlapTokens}
                  onChange={(event) => setDraft({
                    ...activeDraft,
                    chunking: { ...activeDraft.chunking, overlapTokens: Number(event.target.value) || 0 },
                  })}
                  className="h-7 w-full rounded-lg border border-border bg-background px-2 text-xs"
                />
              </label>
            </div>
            <div className="flex gap-1.5">
              {(["local", "openai"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setDraft({
                    ...activeDraft,
                    provider: kind === activeDraft.provider.kind
                      ? activeDraft.provider
                      : kind === "local"
                        ? { kind: "local", id: "multilingual-e5-small", model: "Xenova/multilingual-e5-small", dimensions: 384, maxInputTokens: 512 }
                        : { kind: "openai", id: "pleiades", baseUrl: "", model: "" },
                  })}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px]",
                    activeDraft.provider.kind === kind ? "border-sky-500 text-sky-600 dark:text-sky-400" : "border-border text-muted-foreground",
                  )}
                >
                  {kind === "local" ? "Modelo local" : "OpenAI-compatible / Pleiades"}
                </button>
              ))}
            </div>
            {activeDraft.provider.kind === "openai" ? (
              <div className="grid gap-1.5">
                <input
                  value={activeDraft.provider.baseUrl}
                  onChange={(event) => {
                    if (activeDraft.provider.kind !== "openai") return;
                    setDraft({ ...activeDraft, provider: { ...activeDraft.provider, baseUrl: event.target.value } });
                  }}
                  placeholder="https://pleiades.instituicao"
                  className="h-7 w-full rounded-lg border border-border bg-background px-2 text-xs"
                />
                <input
                  value={activeDraft.provider.model}
                  onChange={(event) => {
                    if (activeDraft.provider.kind !== "openai") return;
                    setDraft({ ...activeDraft, provider: { ...activeDraft.provider, model: event.target.value, id: event.target.value || "openai-compatible" } });
                  }}
                  placeholder="Modelo de embeddings"
                  className="h-7 w-full rounded-lg border border-border bg-background px-2 text-xs"
                />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder="Chave (salva localmente, não no workspace)"
                  className="h-7 w-full rounded-lg border border-border bg-background px-2 text-xs"
                />
              </div>
            ) : (
              <div className="text-[11px] text-muted-foreground">
                multilingual-e5-small · 384 dimensões · roda em CPU
              </div>
            )}
            {draft ? (
              <Button size="sm" variant="secondary" className="h-7 text-xs" disabled={busy} onClick={() => void runAction("save")}>
                {busy ? "Salvando…" : "Aplicar configuração"}
              </Button>
            ) : null}
          </div>
        ) : null}

        {error ? <div className="text-xs text-red-600 dark:text-red-400">{error}</div> : null}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2">
          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={busy || !isEnabled} onClick={() => void runAction("reindex")}>
            <RefreshCw size={12} /> Reindexar
          </Button>
          {status.paused ? (
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={busy || !isEnabled} onClick={() => void runAction("resume")}>
              <Play size={12} /> Retomar
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={busy || !isEnabled} onClick={() => void runAction("pause")}>
              <Pause size={12} /> Pausar
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
