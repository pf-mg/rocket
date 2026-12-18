import rawManifest from "../../../generated/help-docs.json";
import type { Language } from "../../../i18n";

export type HelpLocale = string;
export type HelpDirection = "ltr" | "rtl";

export type HelpArticle = {
  slug: string;
  section: string;
  title: string;
  description: string;
  order: number;
  tags: string[];
  html: string;
  searchText: string;
};

export type HelpLocaleBundle = {
  label: string;
  shortLabel: string;
  dir: HelpDirection;
  sections: Record<string, string>;
  articles: HelpArticle[];
};

type HelpManifest = {
  version: number;
  defaultLocale: HelpLocale;
  fallbackLocale: HelpLocale;
  locales: Record<HelpLocale, HelpLocaleBundle>;
};

export const HELP_MANIFEST = rawManifest as unknown as HelpManifest;
export const DEFAULT_HELP_LOCALE: HelpLocale = HELP_MANIFEST.defaultLocale || "pt-BR";
export const FALLBACK_HELP_LOCALE: HelpLocale = HELP_MANIFEST.fallbackLocale || "en";
export const HELP_SITE_URL = "https://pf-mg.github.io/rocket";

export function resolveHelpLocale(language: Language | string): HelpLocale {
  const raw = String(language);
  if (HELP_MANIFEST.locales[raw]) return raw;
  const normalized = raw.toLowerCase();
  if (normalized.startsWith("pt") && HELP_MANIFEST.locales[DEFAULT_HELP_LOCALE]) {
    return DEFAULT_HELP_LOCALE;
  }
  if (HELP_MANIFEST.locales[normalized]) return normalized;
  return HELP_MANIFEST.locales[FALLBACK_HELP_LOCALE] ? FALLBACK_HELP_LOCALE : DEFAULT_HELP_LOCALE;
}

export function getHelpBundle(locale: HelpLocale): HelpLocaleBundle {
  return HELP_MANIFEST.locales[locale]
    ?? HELP_MANIFEST.locales[FALLBACK_HELP_LOCALE]
    ?? HELP_MANIFEST.locales[DEFAULT_HELP_LOCALE];
}

export function getHelpArticle(locale: HelpLocale, slug: string): HelpArticle | null {
  const normalized = slug.replace(/^\/+|\/+$/g, "");
  return getHelpBundle(locale).articles.find((article) => article.slug === normalized) ?? null;
}

export function getHelpSections(locale: HelpLocale): Array<{
  id: string;
  title: string;
  articles: HelpArticle[];
}> {
  const bundle = getHelpBundle(locale);
  const grouped = new Map<string, HelpArticle[]>();
  for (const article of bundle.articles) {
    const list = grouped.get(article.section) ?? [];
    list.push(article);
    grouped.set(article.section, list);
  }
  return Object.entries(bundle.sections)
    .map(([id, title]) => ({ id, title, articles: grouped.get(id) ?? [] }))
    .filter((section) => section.articles.length > 0);
}

export function helpArticleRoute(slug: string): string {
  return `/help/${slug.replace(/^\/+|\/+$/g, "")}`;
}

export function helpSitePageUrl(locale: HelpLocale, slug?: string | null): string {
  const base = (import.meta.env.VITE_ROCKET_DOCS_SITE_URL ?? HELP_SITE_URL).replace(/\/+$/g, "");
  const resolvedLocale = resolveHelpLocale(locale);
  const localePrefix = resolvedLocale === DEFAULT_HELP_LOCALE ? "" : `/${resolvedLocale}`;
  const slugPart = slug ? `/${slug.replace(/^\/+|\/+$/g, "")}/` : "/";
  return `${base}${localePrefix}${slugPart}`;
}

export function helpSiteUrl(): string {
  return (import.meta.env.VITE_ROCKET_DOCS_SITE_URL ?? HELP_SITE_URL).replace(/\/+$/g, "");
}

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export type HelpSearchResult = {
  article: HelpArticle;
  score: number;
  excerpt: string;
};

function matchExcerpt(article: HelpArticle, query: string): string {
  const normalized = normalizeSearchText(article.searchText);
  const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  let index = -1;
  for (const term of terms) {
    const next = normalized.indexOf(term);
    if (next >= 0 && (index < 0 || next < index)) index = next;
  }
  const start = Math.max(0, index - 70);
  const excerpt = article.searchText.slice(start, start + 220).trim();
  return `${start > 0 ? "…" : ""}${excerpt}${start + 220 < article.searchText.length ? "…" : ""}`;
}

export function searchHelpArticles(locale: HelpLocale, query: string): HelpSearchResult[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const terms = normalizeSearchText(trimmed).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return getHelpBundle(locale).articles
    .map((article) => {
      const path = normalizeSearchText(article.slug);
      const title = normalizeSearchText(article.title);
      const description = normalizeSearchText(article.description);
      const tags = normalizeSearchText(article.tags.join(" "));
      const body = normalizeSearchText(article.searchText);
      let score = 0;
      for (const term of terms) {
        if (path.includes(term)) score += 12;
        if (title.includes(term)) score += 8;
        if (description.includes(term)) score += 5;
        if (tags.includes(term)) score += 4;
        if (body.includes(term)) score += 1;
      }
      return { article, score, excerpt: score > 0 ? matchExcerpt(article, trimmed) : "" };
    })
    .filter((result) => result.score > 0)
    .sort((a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title))
    .slice(0, 8);
}
