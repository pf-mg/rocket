import type { SettingsTab } from "@/app/types";
import { t } from "@/i18n";

import { SETTINGS_SEARCH_ENTRIES } from "./settings-search-entries";

/** Text shown on a settings page: a translation key, or a literal for untranslated UI. */
export type SettingsSearchText = string | { literal: string };

/** Conditions under which an option is rendered on its page. */
export type SettingsSearchRequirement =
  | "desktop"
  | "electron"
  | "local-runtime"
  | "native-menu-bar"
  | "alpha-channel";

export type SettingsSearchEntry = {
  id: string;
  tab: SettingsTab;
  /** Route below /settings, when it is more specific than the tab. */
  path?: string;
  title: SettingsSearchText;
  section?: SettingsSearchText;
  /** Descriptions, choices and button labels that belong to the option. */
  texts?: SettingsSearchText[];
  /** Extra words that are matched but never shown. */
  keywords?: string;
  requires?: SettingsSearchRequirement;
};

export type SettingsSearchTarget = {
  tab: SettingsTab;
  path: string;
  /** On-page texts to look for, most specific first. Empty for a whole page. */
  anchors: string[];
};

export type SettingsSearchResult = SettingsSearchTarget & {
  id: string;
  title: string;
  breadcrumb: string;
  excerpt: string | null;
};

export type SettingsSearchPage = { tab: SettingsTab; label: string; description: string };

// Scripts written without spaces between words match anywhere in the text.
const UNSPACED_SCRIPT = /[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff]/;

/** Lowercases, drops diacritics and turns punctuation into single spaces. */
export function normalizeSettingsSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
}

export function resolveSettingsSearchText(text: SettingsSearchText) {
  return typeof text === "string" ? t(text) : text.literal;
}

/** Lets a singular find its plural and the reverse, as in "permissão" and "permissões". */
function foldPlurals(normalizedText: string) {
  return normalizedText
    .replace(/oes(?= |$)/g, "ao")
    .replace(/([a-z]{3})s(?= |$)/g, "$1");
}

function startsWord(normalizedText: string, token: string) {
  return ` ${normalizedText}`.includes(` ${token}`);
}

function matchesToken(normalizedText: string, token: string) {
  if (UNSPACED_SCRIPT.test(token)) return normalizedText.includes(token);
  return startsWord(normalizedText, token) || startsWord(foldPlurals(normalizedText), foldPlurals(token));
}

const EXCERPT_LEADING_WORDS = 4;

/** Starts the text shortly before the first matching word, so the match stays visible. */
function excerptAround(text: string, tokens: string[]) {
  const words = text.split(/\s+/);
  const index = words.findIndex((word) => {
    const normalized = normalizeSettingsSearchText(word);
    return tokens.some((token) => matchesToken(normalized, token));
  });
  if (index <= EXCERPT_LEADING_WORDS) return text;
  return `…${words.slice(index - EXCERPT_LEADING_WORDS).join(" ")}`;
}

type Candidate = SettingsSearchTarget & {
  id: string;
  title: string;
  breadcrumb: string;
  texts: string[];
  keywords: string;
};

function buildCandidates(
  pages: SettingsSearchPage[],
  requirements: ReadonlySet<SettingsSearchRequirement>,
): Candidate[] {
  return pages.flatMap((page) => {
    const pageCandidate: Candidate = {
      id: `page:${page.tab}`,
      tab: page.tab,
      path: page.tab,
      anchors: [],
      title: page.label,
      breadcrumb: "",
      texts: [page.description],
      keywords: "",
    };
    const options = SETTINGS_SEARCH_ENTRIES
      .filter((entry) => entry.tab === page.tab && (!entry.requires || requirements.has(entry.requires)))
      .map((entry): Candidate => {
        const title = resolveSettingsSearchText(entry.title);
        const section = entry.section ? resolveSettingsSearchText(entry.section) : null;
        return {
          id: entry.id,
          tab: entry.tab,
          path: entry.path ?? entry.tab,
          anchors: section ? [title, section] : [title],
          title,
          breadcrumb: section ? `${page.label} › ${section}` : page.label,
          texts: (entry.texts ?? []).map(resolveSettingsSearchText),
          keywords: entry.keywords ?? "",
        };
      });
    return [pageCandidate, ...options];
  });
}

/**
 * Finds settings by the text people see on each page, in the current language.
 * Every word of the query must start a word of the option.
 */
export function searchSettings(
  query: string,
  pages: SettingsSearchPage[],
  requirements: ReadonlySet<SettingsSearchRequirement>,
): SettingsSearchResult[] {
  const normalizedQuery = normalizeSettingsSearchText(query);
  if (!normalizedQuery) return [];
  const tokens = normalizedQuery.split(" ");

  return buildCandidates(pages, requirements)
    .flatMap((candidate) => {
      const title = normalizeSettingsSearchText(candidate.title);
      const texts = candidate.texts.map(normalizeSettingsSearchText);
      const context = normalizeSettingsSearchText(`${candidate.breadcrumb} ${candidate.keywords}`);
      const outsideTitle = tokens.filter((token) => !matchesToken(title, token));

      let score = (tokens.length - outsideTitle.length) * 4;
      let ownMatch = outsideTitle.length < tokens.length;
      for (const token of outsideTitle) {
        if (texts.some((text) => matchesToken(text, token))) {
          score += 2;
          ownMatch = true;
        } else if (matchesToken(context, token)) {
          score += 1;
        } else {
          return [];
        }
      }
      if (outsideTitle.length === 0) {
        score += title === normalizedQuery ? 6 : title.startsWith(normalizedQuery) ? 4 : 2;
      }
      // An option that matches only through its page or section still counts, but ranks last.
      if (!ownMatch) score = 0;

      const matchedText = outsideTitle.length > 0
        ? texts.findIndex((text) => outsideTitle.some((token) => matchesToken(text, token)))
        : -1;
      const sourceText = matchedText >= 0 ? candidate.texts[matchedText] : undefined;
      return [{
        score,
        result: {
          id: candidate.id,
          tab: candidate.tab,
          path: candidate.path,
          anchors: candidate.anchors,
          title: candidate.title,
          breadcrumb: candidate.breadcrumb,
          excerpt: sourceText ? excerptAround(sourceText, outsideTitle) : null,
        },
      }];
    })
    .sort((left, right) => right.score - left.score)
    .map((match) => match.result);
}

/** Finds the element whose own text is exactly one of the anchors, trying them in order. */
export function findSettingsSearchAnchor(root: HTMLElement, anchors: string[]): HTMLElement | null {
  for (const anchor of anchors) {
    const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent?.trim() === anchor && node.parentElement) return node.parentElement;
    }
  }
  return null;
}
