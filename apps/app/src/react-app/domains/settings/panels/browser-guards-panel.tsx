/** @jsxImportSource react */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { CheckCircle2, CircleAlert, LoaderCircle, Pencil, Plus, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { codeToHtml } from "shiki";

import {
  browserGuardsEditingAvailable,
  getBrowserGuardsConfig,
  resetBrowserGuardsConfig,
  saveBrowserGuardsConfig,
  type BrowserGuardConfig,
  type BrowserGuardsSnapshot,
  type BrowserGuardSite,
} from "../../../../app/lib/desktop";
import { t } from "@/i18n";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { SettingsNotice } from "../settings-section";
import {
  LayoutSection,
  LayoutSectionDescription,
  LayoutSectionHeader,
  LayoutSectionTitle,
} from "../settings-layout";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function prettySite(site: unknown): string {
  return JSON.stringify(site, null, 2);
}

function siteDomains(site: BrowserGuardSite): string[] {
  return Array.isArray(site?.domains)
    ? site.domains.filter((domain): domain is string => typeof domain === "string" && domain.trim().length > 0)
    : [];
}

function siteLabel(site: BrowserGuardSite): string {
  const domains = siteDomains(site);
  if (domains.length) return domains.join(", ");
  if (typeof site?.id === "string" && site.id.trim()) return site.id;
  return t("browser_guards.no_domains");
}

function newSiteTemplate(existing: BrowserGuardSite[]): BrowserGuardSite {
  const ids = new Set(existing.map((site) => (typeof site?.id === "string" ? site.id : "")).filter(Boolean));
  let id = "novo-site";
  let suffix = 1;
  while (ids.has(id)) {
    suffix += 1;
    id = `novo-site-${suffix}`;
  }
  return {
    id,
    domains: ["example.test"],
    navigation: {
      path: "/",
      actionParam: "acao",
      blockedActionPatterns: ["excluir*"],
      offLimitsPatterns: [],
    },
    labels: { blockedTerms: ["salvar", "excluir"] },
    hints: [],
  };
}

const highlightCache = new Map<string, string>();

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function plainHighlight(value: string): string {
  return `<pre class="shiki"><code>${escapeHtml(value)}</code></pre>`;
}

function JsonHighlightEditor({
  value,
  onChange,
  textareaRef,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  ariaLabel: string;
}) {
  const highlightRef = useRef<HTMLDivElement | null>(null);
  const [html, setHtml] = useState(() => highlightCache.get(value) ?? plainHighlight(value));

  const syncScroll = useCallback((textarea: HTMLTextAreaElement | null) => {
    const highlight = highlightRef.current;
    if (!textarea || !highlight) return;
    highlight.scrollTop = textarea.scrollTop;
    highlight.scrollLeft = textarea.scrollLeft;
  }, []);

  useEffect(() => {
    const cached = highlightCache.get(value);
    if (cached) {
      setHtml(cached);
      return;
    }
    let cancelled = false;
    codeToHtml(value, {
      lang: "json",
      themes: { light: "github-light", dark: "github-dark" },
    })
      .then((highlighted) => {
        highlightCache.set(value, highlighted);
        if (!cancelled) setHtml(highlighted);
      })
      .catch(() => {
        // Highlighting is an enhancement; the plain highlighted layer stays.
      });
    return () => {
      cancelled = true;
    };
  }, [value]);

  useEffect(() => {
    syncScroll(textareaRef.current);
  }, [html, syncScroll, textareaRef]);

  return (
    <div className="relative h-[460px] overflow-hidden rounded-2xl border border-dls-border bg-dls-surface font-mono text-xs leading-5">
      <div
        ref={highlightRef}
        aria-hidden="true"
        className="browser-guards-editor pointer-events-none absolute inset-0 overflow-auto"
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onScroll={(event) => syncScroll(event.currentTarget)}
        aria-label={ariaLabel}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="off"
        className="absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent p-4 font-mono text-xs leading-5 text-transparent outline-none selection:bg-blue-500/30"
        style={{ caretColor: "var(--dls-text-primary, currentColor)" }}
      />
    </div>
  );
}

export function BrowserGuardsPanel() {
  const available = useMemo(() => browserGuardsEditingAvailable(), []);
  const [snapshot, setSnapshot] = useState<BrowserGuardsSnapshot | null>(null);
  const [sites, setSites] = useState<BrowserGuardSite[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [editorText, setEditorText] = useState("");
  const [editorError, setEditorError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const applySnapshot = useCallback((next: BrowserGuardsSnapshot, preferredIndex: number | null = 0) => {
    const list = Array.isArray(next.config?.sites) ? next.config.sites : [];
    const index = list.length ? Math.min(Math.max(preferredIndex ?? 0, 0), list.length - 1) : null;
    setSnapshot(next);
    setSites(list);
    setSelectedIndex(index);
    setEditorText(index !== null ? prettySite(list[index]) : "");
    setEditorError(null);
    setDirty(false);
    setError(null);
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await getBrowserGuardsConfig();
      applySnapshot(next, 0);
    } catch (loadError) {
      setError(errorText(loadError));
    }
  }, [applySnapshot]);

  useEffect(() => {
    if (!available) return;
    void load();
  }, [available, load]);

  const selectSite = (index: number) => {
    if (index === selectedIndex) return;
    if (editorError) {
      toast.error(t("browser_guards.fix_json_first"));
      return;
    }
    setSelectedIndex(index);
    setEditorText(prettySite(sites[index]));
    setEditorError(null);
  };

  const handleEditorChange = (text: string) => {
    setEditorText(text);
    setDirty(true);
    setError(null);
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setEditorError(t("browser_guards.object_required"));
        return;
      }
      setEditorError(null);
      setSites((current) => current.map((site, index) => (index === selectedIndex ? parsed as BrowserGuardSite : site)));
    } catch (parseError) {
      setEditorError(errorText(parseError));
    }
  };

  const focusEditor = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  };

  const addSite = () => {
    if (editorError) {
      toast.error(t("browser_guards.fix_json_first"));
      return;
    }
    const site = newSiteTemplate(sites);
    const next = [...sites, site];
    setSites(next);
    setSelectedIndex(next.length - 1);
    setEditorText(prettySite(site));
    setEditorError(null);
    setError(null);
    setDirty(true);
    requestAnimationFrame(() => focusEditor());
  };

  const removeSite = () => {
    if (selectedIndex === null) return;
    if (!window.confirm(t("browser_guards.remove_confirm", undefined, { domain: siteLabel(sites[selectedIndex] ?? {}) }))) return;
    const next = sites.filter((_, index) => index !== selectedIndex);
    const nextIndex = next.length ? Math.min(selectedIndex, next.length - 1) : null;
    setSites(next);
    setSelectedIndex(nextIndex);
    setEditorText(nextIndex !== null ? prettySite(next[nextIndex]) : "");
    setEditorError(null);
    setError(null);
    setDirty(true);
  };

  const save = async () => {
    let nextSites = sites;
    if (selectedIndex !== null) {
      try {
        const parsed: unknown = JSON.parse(editorText);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error(t("browser_guards.object_required"));
        }
        nextSites = sites.map((site, index) => (index === selectedIndex ? parsed as BrowserGuardSite : site));
        setEditorError(null);
      } catch (parseError) {
        setEditorError(errorText(parseError));
        return;
      }
    }
    const config: BrowserGuardConfig = { version: 1, sites: nextSites };
    setBusy(true);
    setError(null);
    try {
      const saved = await saveBrowserGuardsConfig(config);
      applySnapshot(saved, selectedIndex);
      toast.success(t("browser_guards.saved_toast"));
    } catch (saveError) {
      setError(errorText(saveError));
      toast.error(errorText(saveError));
    } finally {
      setBusy(false);
    }
  };

  const restoreDefaults = async () => {
    if (!window.confirm(t("browser_guards.reset_confirm"))) return;
    setBusy(true);
    setError(null);
    try {
      const restored = await resetBrowserGuardsConfig();
      applySnapshot(restored, 0);
      toast.success(t("browser_guards.reset_toast"));
    } catch (resetError) {
      setError(errorText(resetError));
      toast.error(errorText(resetError));
    } finally {
      setBusy(false);
    }
  };

  const selectedSite = selectedIndex !== null ? sites[selectedIndex] ?? null : null;

  return (
    <div className="flex w-full flex-col gap-6">
      <LayoutSection>
        <LayoutSectionHeader>
          <LayoutSectionTitle>
            <ShieldCheck size={16} aria-hidden="true" />
            {t("browser_guards.title")}
          </LayoutSectionTitle>
          <LayoutSectionDescription>{t("browser_guards.description")}</LayoutSectionDescription>
        </LayoutSectionHeader>

        {error ? <SettingsNotice tone="error">{error}</SettingsNotice> : null}

        {!available ? (
          <SettingsNotice>{t("browser_guards.unavailable")}</SettingsNotice>
        ) : !snapshot ? (
          <SettingsNotice>{t("browser_guards.loading")}</SettingsNotice>
        ) : (
          <section className="overflow-hidden rounded-3xl border border-dls-border bg-dls-card">
            <div className="flex min-h-[520px] flex-col @xl/settings:flex-row">
              <aside className="flex w-full shrink-0 flex-col border-b border-dls-border @xl/settings:w-64 @xl/settings:border-b-0 @xl/settings:border-r">
                <div className="flex flex-wrap items-center gap-1 border-b border-dls-border p-2">
                  <Button type="button" size="sm" variant="outline" onClick={addSite} disabled={busy}>
                    <Plus size={14} aria-hidden="true" />
                    {t("browser_guards.add")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={focusEditor} disabled={selectedIndex === null || busy}>
                    <Pencil size={14} aria-hidden="true" />
                    {t("browser_guards.edit")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={removeSite}
                    disabled={selectedIndex === null || busy}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    {t("browser_guards.remove")}
                  </Button>
                </div>
                <ul className="max-h-[520px] flex-1 divide-y divide-dls-border overflow-y-auto">
                  {sites.map((site, index) => {
                    const selected = index === selectedIndex;
                    return (
                      <li key={`${index}-${typeof site?.id === "string" ? site.id : ""}`}>
                        <button
                          type="button"
                          onClick={() => selectSite(index)}
                          aria-current={selected ? "true" : undefined}
                          className={`flex w-full min-w-0 flex-col gap-0.5 px-3 py-2.5 text-left transition-colors ${
                            selected ? "bg-blue-2 text-dls-text" : "hover:bg-dls-hover"
                          }`}
                        >
                          <span className="block truncate text-sm font-medium">{siteLabel(site) || t("browser_guards.no_domains")}</span>
                          {typeof site?.id === "string" && site.id.trim() ? (
                            <span className="block truncate font-mono text-[11px] text-muted-foreground">{site.id}</span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                  {!sites.length ? (
                    <li className="p-4 text-xs text-muted-foreground">{t("browser_guards.empty")}</li>
                  ) : null}
                </ul>
              </aside>

              <div className="flex min-w-0 flex-1 flex-col">
                {selectedSite ? (
                  <>
                    <div className="flex flex-col gap-0.5 border-b border-dls-border px-4 py-3">
                      <span className="text-xs font-medium text-dls-text">{t("browser_guards.editor_title")}</span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">{siteLabel(selectedSite)}</span>
                    </div>
                    <div className="flex flex-1 flex-col gap-2 p-4">
                      <JsonHighlightEditor
                        key={selectedIndex ?? "none"}
                        value={editorText}
                        onChange={handleEditorChange}
                        textareaRef={textareaRef}
                        ariaLabel={t("browser_guards.editor_label")}
                      />
                      {editorError ? (
                        <SettingsNotice tone="error">
                          {t("browser_guards.invalid_json", undefined, { message: editorError })}
                        </SettingsNotice>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">{t("browser_guards.editor_hint")}</p>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
                    {t("browser_guards.select")}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-dls-border px-4 py-3 @lg/settings:flex-row @lg/settings:items-center @lg/settings:justify-between">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span aria-live="polite" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {busy ? (
                    <>
                      <LoaderCircle size={12} className="animate-spin" aria-hidden="true" />
                      {t("browser_guards.saving")}
                    </>
                  ) : dirty ? (
                    <>
                      <CircleAlert size={12} className="text-amber-10" aria-hidden="true" />
                      {t("browser_guards.unsaved")}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={12} aria-hidden="true" />
                      {t("browser_guards.saved")}
                    </>
                  )}
                </span>
                {snapshot.path ? (
                  <span className="truncate font-mono text-[11px] text-muted-foreground" title={snapshot.path}>
                    {t("browser_guards.file_hint", undefined, { path: snapshot.path })}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => void restoreDefaults()} disabled={busy}>
                  <RotateCcw size={14} aria-hidden="true" />
                  {t("browser_guards.reset")}
                </Button>
                <Button type="button" size="sm" onClick={() => void save()} disabled={busy || Boolean(editorError) || !dirty}>
                  {busy ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
                  {t("browser_guards.save")}
                </Button>
              </div>
            </div>
          </section>
        )}
      </LayoutSection>
    </div>
  );
}
