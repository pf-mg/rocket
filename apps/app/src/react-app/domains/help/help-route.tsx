/** @jsxImportSource react */
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  ExternalLink,
  LifeBuoy,
  RotateCcw,
  Search,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { currentLocale, t } from "@/i18n";
import { resolveExtensionIconSrc } from "../../design-system/extension-icon-src";
import { usePlatform } from "../../kernel/platform";
import {
  getHelpArticle,
  getHelpBundle,
  getHelpSections,
  helpArticleRoute,
  helpSitePageUrl,
  helpSiteUrl,
  resolveHelpLocale,
  searchHelpArticles,
  type HelpArticle,
  type HelpLocale,
} from "./help-docs";
import { openFeedbackDialog } from "./help-feedback-host";
import { requestProductTour } from "./help-progress";
import { tourEntryRoute } from "./tour-navigation";
import { readActiveWorkspaceId, readLastSessionFor } from "../../shell/session-memory";
import { useBootState } from "../../shell/boot-state";



function slugFromPathname(pathname: string): string {
  const rest = pathname.replace(/^\/help\/?/, "").replace(/\/+$/g, "");
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

function HelpSidebar(props: {
  locale: HelpLocale;
  activeSlug: string | null;
  onNavigate: (to: string) => void;
}) {
  const sections = useMemo(() => getHelpSections(props.locale), [props.locale]);
  return (
    <nav aria-label={t("help.contents")} className="space-y-5">
      {sections.map((section) => (
        <div key={section.id}>
          <div className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            {section.title}
          </div>
          <ul className="space-y-0.5">
            {section.articles.map((article) => {
              const active = article.slug === props.activeSlug;
              return (
                <li key={article.slug}>
                  <button
                    type="button"
                    className={`w-full rounded-lg px-2 py-1.5 text-left text-[12.5px] leading-snug transition-colors ${
                      active
                        ? "bg-primary/10 font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => props.onNavigate(helpArticleRoute(article.slug))}
                  >
                    {article.title}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function HelpSearchResults(props: {
  query: string;
  locale: HelpLocale;
  onNavigate: (to: string) => void;
}) {
  const results = useMemo(() => searchHelpArticles(props.locale, props.query), [props.locale, props.query]);
  if (results.length === 0) {
    return (
      <div className="rounded-2xl border border-border bg-muted/20 px-5 py-8 text-center">
        <div className="text-sm font-medium text-foreground">{t("help.no_results")}</div>
        <p className="mt-1 text-xs text-muted-foreground">{t("help.no_results_desc")}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        {t("help.search_results", { count: results.length })}
      </div>
      {results.map((result) => (
        <button
          key={result.article.slug}
          type="button"
          className="block w-full rounded-2xl border border-border bg-background p-4 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
          onClick={() => props.onNavigate(helpArticleRoute(result.article.slug))}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">{result.article.title}</div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{result.article.description}</p>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground/80">{result.excerpt}</p>
            </div>
            <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          </div>
        </button>
      ))}
    </div>
  );
}

function HelpHome(props: {
  locale: HelpLocale;
  onNavigate: (to: string) => void;
  onReplayTour: () => void;
}) {
  const sections = useMemo(() => getHelpSections(props.locale), [props.locale]);
  return (
    <div className="space-y-8">
      <div className="rounded-3xl border border-border bg-gradient-to-br from-background to-muted/30 px-6 py-8 sm:px-8">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <LifeBuoy className="size-4" />
          {t("help.eyebrow")}
        </div>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {t("help.title")}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          {t("help.subtitle")}
        </p>
        <div className="mt-4">
          <Button type="button" variant="outline" size="sm" onClick={props.onReplayTour}>
            <RotateCcw className="size-3.5" />
            {t("quick_start.replay_tour")}
          </Button>
        </div>
      </div>

      {sections.map((section) => (
        <section key={section.id}>
          <h2 className="mb-3 text-sm font-semibold text-foreground">{section.title}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {section.articles.map((article) => (
              <button
                key={article.slug}
                type="button"
                className="rounded-2xl border border-border bg-background p-4 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
                onClick={() => props.onNavigate(helpArticleRoute(article.slug))}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-foreground">{article.title}</div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{article.description}</p>
                  </div>
                  <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                </div>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function HelpArticleView(props: {
  locale: HelpLocale;
  article: HelpArticle;
  onNavigate: (to: string) => void;
  onOpenExternal: (url: string) => void;
  onOpenFeedback: () => void;
}) {
  const handleContentClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    if (href.startsWith("/help/")) {
      event.preventDefault();
      props.onNavigate(href);
      return;
    }
    if (href.startsWith("#")) return;
    if (/^(https?:|mailto:)/i.test(href)) {
      event.preventDefault();
      props.onOpenExternal(href);
    }
  };

  return (
    <article className="min-w-0">
      <button
        type="button"
        className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => props.onNavigate("/help")}
      >
        <ArrowLeft className="size-3.5" />
        {t("help.all_articles")}
      </button>
      <div
        className="help-article prose prose-neutral max-w-none text-sm leading-7 text-foreground dark:prose-invert prose-headings:tracking-tight prose-h1:text-2xl prose-h2:mt-7 prose-h2:text-lg prose-h3:text-base prose-p:text-foreground/90 prose-li:text-foreground/90 prose-a:font-medium prose-a:text-primary prose-a:underline-offset-2 prose-code:rounded prose-code:bg-muted prose-code:px-1 prose-code:py-0.5 prose-pre:bg-muted/50"
        onClick={handleContentClick}
        dangerouslySetInnerHTML={{ __html: props.article.html }}
      />
      <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
        <Button type="button" variant="outline" size="sm" onClick={props.onOpenFeedback}>
          <LifeBuoy className="size-3.5" />
          {t("help.feedback")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => props.onOpenExternal(helpSitePageUrl(props.locale, props.article.slug))}
        >
          <ExternalLink className="size-3.5" />
          {t("help.open_site")}
        </Button>
      </div>
    </article>
  );
}

export function HelpRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const platform = usePlatform();
  const { markRouteReady } = useBootState();
  const locale = resolveHelpLocale(currentLocale());
  const bundle = getHelpBundle(locale);
  const direction = bundle.dir === "rtl" ? "rtl" : "ltr";
  const slug = slugFromPathname(location.pathname);
  const article = slug ? getHelpArticle(locale, slug) : null;
  const [query, setQuery] = useState("");

  useEffect(() => {
    markRouteReady();
  }, [markRouteReady]);

  useEffect(() => {
    document.title = article ? `${article.title} — ${t("help.rocket_help")}` : `${t("help.rocket_help")} — Rocket`;
  }, [article]);

  const navigateHelp = (to: string) => {
    setQuery("");
    navigate(to);
  };

  const openExternal = (url: string) => {
    platform.openLink(url);
  };

  const activeSlug = article?.slug ?? null;

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground" dir={direction}>
      {/* On macOS the window uses hiddenInset title bar controls: reserve the
          traffic-light area on the left while keeping normal padding on Windows. */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border pl-3 pr-3 mac:pl-20 mac:titlebar-drag">
        <div className="flex min-w-0 items-center gap-2 mac:titlebar-no-drag">
          <button
            type="button"
            className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={t("help.back_to_app")}
            title={t("help.back_to_app")}
            onClick={() => navigate("/session")}
          >
            <ArrowLeft className="size-4" />
          </button>
          <button
            type="button"
            className="flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-muted"
            onClick={() => navigateHelp("/help")}
          >
            <img src={resolveExtensionIconSrc("/rocket-mark.svg")} alt="" className="size-5 shrink-0 dark:hidden" />
            <img src={resolveExtensionIconSrc("/rocket-mark-dark.svg")} alt="" className="hidden size-5 shrink-0 dark:block" />
            <span className="truncate text-[13px] font-semibold tracking-tight">Rocket</span>
            <span className="hidden rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
              {t("help.rocket_help")}
            </span>
          </button>
        </div>

        <div className="mx-auto hidden w-full max-w-md items-center md:flex mac:titlebar-no-drag">
          <div className="relative w-full">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder={t("help.search_placeholder")}
              className="h-8 w-full rounded-full bg-muted/40 pl-8 pr-8 text-xs"
              aria-label={t("help.search_placeholder")}
            />
            {query ? (
              <button
                type="button"
                className="absolute right-2 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={t("help.clear_search")}
                onClick={() => setQuery("")}
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 mac:titlebar-no-drag">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="hidden sm:inline-flex"
            onClick={() => openExternal(helpSiteUrl())}
          >
            <ExternalLink className="size-3.5" />
            <span className="hidden lg:inline">{t("help.open_site")}</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={openFeedbackDialog}>
            <LifeBuoy className="size-3.5" />
            <span className="hidden sm:inline">{t("help.feedback")}</span>
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-64 shrink-0 overflow-y-auto border-r border-border px-3 py-5 lg:block">
          <button
            type="button"
            className={`mb-4 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[12.5px] font-medium transition-colors ${
              !slug || !article ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
            onClick={() => navigateHelp("/help")}
          >
            <BookOpen className="size-4" />
            {t("help.home")}
          </button>
          <HelpSidebar locale={locale} activeSlug={activeSlug} onNavigate={navigateHelp} />
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-8 sm:py-10">
            <div className="mb-5 md:hidden">
              <div className="relative w-full">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  placeholder={t("help.search_placeholder")}
                  className="h-9 w-full rounded-full bg-muted/40 pl-8 text-xs"
                  aria-label={t("help.search_placeholder")}
                />
              </div>
            </div>

            {query.trim() ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="text-lg font-semibold text-foreground">{t("help.search_title")}</h1>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => setQuery("")}
                  >
                    {t("help.clear_search")}
                  </button>
                </div>
                <HelpSearchResults query={query} locale={locale} onNavigate={navigateHelp} />
              </div>
            ) : slug ? (
              article ? (
                <HelpArticleView
                  locale={locale}
                  article={article}
                  onNavigate={navigateHelp}
                  onOpenExternal={openExternal}
                  onOpenFeedback={openFeedbackDialog}
                />
              ) : (
                <div className="rounded-2xl border border-border bg-muted/20 px-6 py-10 text-center">
                  <div className="text-base font-semibold text-foreground">{t("help.article_not_found")}</div>
                  <p className="mt-1 text-sm text-muted-foreground">{t("help.article_not_found_desc")}</p>
                  <Button type="button" size="sm" className="mt-4" onClick={() => navigateHelp("/help")}>
                    {t("help.home")}
                  </Button>
                </div>
              )
            ) : (
              <HelpHome
                locale={locale}
                onNavigate={navigateHelp}
                onReplayTour={() => {
                  const workspaceId = readActiveWorkspaceId() ?? "";
                  const route = tourEntryRoute({
                    pathname: location.pathname,
                    workspaceId,
                    rememberedSessionId: workspaceId ? readLastSessionFor(workspaceId) : null,
                  });
                  requestProductTour("essential");
                  navigate(route ?? "/session");
                }}
              />
            )}
          </div>
        </main>
      </div>

    </div>
  );
}
