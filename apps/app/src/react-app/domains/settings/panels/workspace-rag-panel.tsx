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
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { SettingsNotice } from "../settings-section";
import {
  LayoutSection,
  LayoutSectionDescription,
  LayoutSectionHeader,
  LayoutSectionTitle,
} from "../settings-layout";

export type WorkspaceRagPanelProps = {
  client: OpenworkServerClient | null;
  workspaceId: string | null;
  isRemote?: boolean;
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

function stateTone(status: OpenworkRagStatus): string {
  if (status.state === "error") return "text-red-600 dark:text-red-400";
  if (status.state === "paused") return "text-amber-600 dark:text-amber-400";
  if (status.state === "syncing") return "text-sky-600 dark:text-sky-400";
  if (status.state === "up_to_date") return "text-emerald-600 dark:text-emerald-400";
  return "text-muted-foreground";
}

const inputClass = "h-8 w-full rounded-lg border border-border bg-background px-2 text-xs";

export function WorkspaceRagPanel({ client, workspaceId, isRemote = false }: WorkspaceRagPanelProps) {
  const [status, setStatus] = useState<OpenworkRagStatus | null>(null);
  const [config, setConfig] = useState<OpenworkRagConfig | null>(null);
  const [draft, setDraft] = useState<OpenworkRagConfig | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const available = Boolean(client && workspaceId && !isRemote);

  const load = useCallback(async () => {
    if (!client || !workspaceId || isRemote) return;
    setLoading(true);
    try {
      const result = await client.getRagConfig(workspaceId);
      setStatus(result.status);
      setConfig(result.config);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar a configuração do RAG");
      setStatus(null);
      setConfig(null);
    } finally {
      setLoading(false);
    }
  }, [client, isRemote, workspaceId]);

  useEffect(() => {
    setStatus(null);
    setConfig(null);
    setDraft(null);
    setApiKey("");
    setError(null);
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

  const applyConfig = useCallback(async () => {
    if (!client || !workspaceId || !draft || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await client.updateRagConfig(workspaceId, {
        config: draft,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setConfig(result.config);
      setDraft(null);
      setApiKey("");
      setStatus(result.status);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao salvar a configuração do RAG");
    } finally {
      setBusy(false);
    }
  }, [apiKey, busy, client, draft, workspaceId]);

  const toggleEnabled = useCallback(async (enabled: boolean) => {
    if (!client || !workspaceId || !config) return;
    if (draft) {
      setDraft({ ...draft, enabled });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await client.updateRagConfig(workspaceId, {
        config: { ...config, enabled },
      });
      setConfig(result.config);
      setStatus(result.status);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao atualizar o RAG");
    } finally {
      setBusy(false);
    }
  }, [client, config, draft, workspaceId]);

  const runAction = useCallback(async (action: "reindex" | "pause" | "resume") => {
    if (!client || !workspaceId || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "reindex") {
        setStatus((await client.ragReindex(workspaceId)).status);
      } else if (action === "pause") {
        setStatus((await client.ragPause(workspaceId)).status);
      } else {
        setStatus((await client.ragResume(workspaceId)).status);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao atualizar o RAG");
    } finally {
      setBusy(false);
    }
  }, [busy, client, workspaceId]);

  const activeDraft = draft ?? config;
  const label = useMemo(() => (status ? stateLabel(status) : ""), [status]);

  return (
    <div data-tour="rag-panel">
      <LayoutSection>
      <LayoutSectionHeader>
        <LayoutSectionTitle>Base de conhecimento (RAG)</LayoutSectionTitle>
        <LayoutSectionDescription>
          Indexa os documentos do workspace (texto, Markdown, PDF, Office, planilhas e ZIPs) para que as
          respostas usem trechos relevantes como fonte.
        </LayoutSectionDescription>
      </LayoutSectionHeader>

      {isRemote ? (
        <SettingsNotice>
          O RAG é executado no servidor que possui o workspace e ainda não está disponível para
          workspaces remotos.
        </SettingsNotice>
      ) : !available ? (
        <SettingsNotice>
          Conecte-se a um workspace local para configurar e ativar o RAG.
        </SettingsNotice>
      ) : loading && !config ? (
        <SettingsNotice>Carregando configuração do RAG…</SettingsNotice>
      ) : !config || !status ? (
        <SettingsNotice tone="error">
          {error ?? "Não foi possível carregar a configuração do RAG."}
        </SettingsNotice>
      ) : (
        <div className="flex flex-col gap-4 rounded-2xl border border-dls-border bg-dls-surface p-4" data-tour="rag-toggle">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-dls-text">Ativar RAG neste workspace</div>
              <div className={cn("mt-0.5 text-xs", stateTone(status))}>{label}</div>
            </div>
            <Switch
              aria-label="Ativar RAG neste workspace"
              checked={activeDraft?.enabled ?? false}
              disabled={busy || !config}
              onCheckedChange={(checked) => void toggleEnabled(checked)}
            />
          </div>

          <div className="space-y-1 rounded-xl border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <div>
              {status.completedFiles} de {status.totalFiles} arquivos · {status.chunks} trechos
              {status.queuedFiles > 0 ? ` · ${status.queuedFiles} na fila` : ""}
              {status.failedFiles > 0 ? ` · ${status.failedFiles} erro(s)` : ""}
              {status.skippedFiles > 0 ? ` · ${status.skippedFiles} ignorado(s)` : ""}
            </div>
            <div>Modelo: {status.model}</div>
            <div>Atualizado em: {formatLastIndexed(status.lastIndexedAt)}</div>
            {status.stage ? <div className="truncate">Estágio: {status.stage}</div> : null}
            {status.lastError ? (
              <div className="break-words text-red-600 dark:text-red-400">{status.lastError}</div>
            ) : null}
          </div>

          {activeDraft ? (
            <div className="grid gap-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Trechos (top-K)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={activeDraft.retrieval.topK}
                    disabled={busy}
                    onChange={(event) => setDraft({
                      ...activeDraft,
                      retrieval: { ...activeDraft.retrieval, topK: Number(event.target.value) || 1 },
                    })}
                    className={inputClass}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Chunk (tokens)</span>
                  <input
                    type="number"
                    min={32}
                    max={2048}
                    value={activeDraft.chunking.targetTokens}
                    disabled={busy}
                    onChange={(event) => setDraft({
                      ...activeDraft,
                      chunking: { ...activeDraft.chunking, targetTokens: Number(event.target.value) || 32 },
                    })}
                    className={inputClass}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Overlap</span>
                  <input
                    type="number"
                    min={0}
                    max={512}
                    value={activeDraft.chunking.overlapTokens}
                    disabled={busy}
                    onChange={(event) => setDraft({
                      ...activeDraft,
                      chunking: { ...activeDraft.chunking, overlapTokens: Number(event.target.value) || 0 },
                    })}
                    className={inputClass}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(["local", "openai"] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    disabled={busy}
                    onClick={() => setDraft({
                      ...activeDraft,
                      provider: kind === activeDraft.provider.kind
                        ? activeDraft.provider
                        : kind === "local"
                          ? { kind: "local", id: "multilingual-e5-small", model: "Xenova/multilingual-e5-small", dimensions: 384, maxInputTokens: 512 }
                          : { kind: "openai", id: "pleiades", baseUrl: "", model: "" },
                    })}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[11px] disabled:opacity-60",
                      activeDraft.provider.kind === kind
                        ? "border-sky-500 text-sky-600 dark:text-sky-400"
                        : "border-border text-muted-foreground",
                    )}
                  >
                    {kind === "local" ? "Modelo local" : "OpenAI-compatible / Pleiades"}
                  </button>
                ))}
              </div>

              {activeDraft.provider.kind === "openai" ? (
                <div className="grid gap-2">
                  <input
                    value={activeDraft.provider.baseUrl}
                    disabled={busy}
                    onChange={(event) => {
                      if (activeDraft.provider.kind !== "openai") return;
                      setDraft({
                        ...activeDraft,
                        provider: { ...activeDraft.provider, baseUrl: event.target.value },
                      });
                    }}
                    placeholder="https://pleiades.instituicao"
                    className={inputClass}
                  />
                  <input
                    value={activeDraft.provider.model}
                    disabled={busy}
                    onChange={(event) => {
                      if (activeDraft.provider.kind !== "openai") return;
                      setDraft({
                        ...activeDraft,
                        provider: {
                          ...activeDraft.provider,
                          model: event.target.value,
                          id: event.target.value || "openai-compatible",
                        },
                      });
                    }}
                    placeholder="Modelo de embeddings"
                    className={inputClass}
                  />
                  <input
                    type="password"
                    value={apiKey}
                    disabled={busy}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="Chave (salva localmente, não no workspace)"
                    className={inputClass}
                  />
                </div>
              ) : (
                <div className="text-[11px] text-muted-foreground">
                  multilingual-e5-small · 384 dimensões · roda em CPU
                </div>
              )}

              {error ? <div className="text-xs text-red-600 dark:text-red-400">{error}</div> : null}

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  disabled={busy || !draft}
                  onClick={() => void applyConfig()}
                >
                  {busy ? "Salvando…" : "Aplicar configuração"}
                </Button>
                {draft ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    disabled={busy}
                    onClick={() => {
                      setDraft(null);
                      setApiKey("");
                      setError(null);
                    }}
                  >
                    Descartar alterações
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3" data-tour="rag-actions">
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 text-xs"
              disabled={busy || !status.enabled}
              onClick={() => void runAction("reindex")}
            >
              <RefreshCw size={12} /> Reindexar
            </Button>
            {status.paused ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                disabled={busy || !status.enabled}
                onClick={() => void runAction("resume")}
              >
                <Play size={12} /> Retomar
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                disabled={busy || !status.enabled}
                onClick={() => void runAction("pause")}
              >
                <Pause size={12} /> Pausar
              </Button>
            )}
          </div>
        </div>
      )}
      </LayoutSection>
    </div>
  );
}
