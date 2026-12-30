import en from "./locales/en";
import zh from "./locales/zh";
import ptBR from "./locales/pt-BR";
import es from "./locales/es";
import {
  CODE_BY_TAG,
  TAG_BY_CODE,
  languageToStore,
  resolveLanguage,
  sanitizeStored,
} from "./resolve";
export const LANGUAGE_PREF_KEY = "openwork.language";

/**
 * Supported languages (internal codes). The shared tags are `en-US`, `pt-BR`,
 * `es-ES` and `zh-CN`; see `./resolve`.
 */
export type Language = "en" | "zh" | "pt-BR" | "es";
export type Locale = Language;

/**
 * All supported languages - single source of truth
 */
export const LANGUAGES: Language[] = ["en", "pt-BR", "es", "zh"];

/**
 * Language options for UI - single source of truth.
 * `tag` is the shared tag, `code` is the short text shown in the badge and
 * `flag` is the image under `public/flags`.
 */
export const LANGUAGE_OPTIONS = [
  { value: "en" as Language, label: "English", nativeName: "English", tag: "en-US", code: "EN-US", flag: "us" },
  { value: "pt-BR" as Language, label: "Portuguese (Brazil)", nativeName: "Português (Brasil)", tag: "pt-BR", code: "PT-BR", flag: "br" },
  { value: "es" as Language, label: "Spanish", nativeName: "Español", tag: "es-ES", code: "ES-ES", flag: "es" },
  { value: "zh" as Language, label: "Chinese (Simplified)", nativeName: "中文 (简体)", tag: "zh-CN", code: "ZH-CN", flag: "cn" },
] as const;

const PLURAL_SUFFIX_EMPTY_LANGUAGES = new Set<Language>(["zh"]);

/**
 * Current translation strings use an English-style plural suffix placeholder.
 * Some locales render the noun without a visible plural marker, so we keep
 * that suffix empty for them.
 */
export const pluralSuffix = (locale: Language, count: number): string => {
  if (PLURAL_SUFFIX_EMPTY_LANGUAGES.has(locale)) {
    return "";
  }

  return count === 1 ? "" : "s";
};

/**
 * Translation maps
 */
const TRANSLATIONS: Record<Language, Record<string, string>> = {
  en,
  zh,
  "pt-BR": ptBR,
  es,
};

/**
 * Type guard to validate if a value is a Language
 * Replaces long chains like: value === "en" || value === "zh"
 */
export const isLanguage = (value: unknown): value is Language => {
  return typeof value === "string" && LANGUAGES.includes(value as Language);
};

let localeValue: Language = "pt-BR";

/**
 * Get current locale
 */
export const currentLocale = (): Language => locale();
function locale(): Language {
  return localeValue;
}

/**
 * BCP 47 tag of the current language (`en-US`, `pt-BR`, `es-ES`, `zh-CN`).
 * Used for the `lang` attribute and for date and number formats.
 */
export const currentLanguageTag = (): string => TAG_BY_CODE[localeValue];

/**
 * Ordered list of preferred languages given by the browser or the system.
 */
export const systemLanguageList = (): string[] => {
  if (typeof navigator === "undefined") return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return navigator.languages.filter((tag): tag is string => typeof tag === "string");
  }
  return typeof navigator.language === "string" && navigator.language ? [navigator.language] : [];
};

/**
 * Set locale and persist only a difference: the choice is written when it
 * differs from the language the system would give, and the stored value is
 * deleted when it equals it.
 */
export const setLocale = (newLocale: Language) => {
  if (!isLanguage(newLocale)) {
    console.warn(`Invalid locale: ${newLocale}, falling back to "en"`);
    newLocale = "en";
  }

  localeValue = newLocale;

  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("lang", TAG_BY_CODE[newLocale]);
  }

  if (typeof window !== "undefined") {
    try {
      const toStore = languageToStore(TAG_BY_CODE[newLocale], systemLanguageList());
      if (toStore === null) {
        window.localStorage.removeItem(LANGUAGE_PREF_KEY);
      } else {
        window.localStorage.setItem(LANGUAGE_PREF_KEY, CODE_BY_TAG[toStore]);
      }
    } catch (e) {
      console.warn("Failed to persist language preference:", e);
    }
  }
};

/**
 * Resolve a translation entry with the locale → English → null fallback chain.
 */
const lookupEntry = (loc: Language, candidateKey: string): string | null => {
  if (TRANSLATIONS[loc]?.[candidateKey]) return TRANSLATIONS[loc][candidateKey];
  if (loc !== "en" && TRANSLATIONS.en?.[candidateKey]) return TRANSLATIONS.en[candidateKey];
  return null;
};

const pluralRulesByLanguage: Record<Language, Intl.PluralRules> = {
  en: new Intl.PluralRules("en"),
  zh: new Intl.PluralRules("zh"),
  "pt-BR": new Intl.PluralRules("pt-BR"),
  es: new Intl.PluralRules("es"),
};
const pluralRule = (loc: Language, count: number): Intl.LDMLPluralRule => {
  return pluralRulesByLanguage[loc].select(count);
};

/**
 * Pick the right key variant for a count. Tries `${key}_zero` (only when count === 0),
 * then `${key}_${rule}` (e.g. `_one` / `_other`), then `${key}_other`, then the bare
 * key. Chinese defines only the bare key and hits the final step. Each candidate
 * runs through the locale → English fallback so an untranslated key still resolves
 * to the English `_one` / `_other` variant.
 */
const resolvePluralKey = (loc: Language, key: string, count: number): string => {
  const candidates: string[] = [];
  if (count === 0) candidates.push(`${key}_zero`);
  candidates.push(`${key}_${pluralRule(loc, count)}`, `${key}_other`, key);

  for (const candidate of candidates) {
    if (lookupEntry(loc, candidate) !== null) return candidate;
  }
  return key;
};

/**
 * Translation function with fallback behavior.
 * - Locale fallback: target language → English → key itself.
 * - Plural fallback: when params include a numeric `count`, the lookup picks
 *   `${key}_one` / `${key}_other` (or `${key}_zero` when count === 0) per
 *   `Intl.PluralRules`, and falls back to the bare key when no variants exist.
 */
type TranslationParams = Record<string, string | number> & { lng?: Language };

export const t = (
  key: string,
  paramsOrLocale?: TranslationParams | Language,
  legacyParams?: Record<string, string | number>,
): string => {
  const params = legacyParams ?? (typeof paramsOrLocale === "string" ? undefined : paramsOrLocale);
  const loc: Language = typeof paramsOrLocale === "string"
    ? paramsOrLocale
    : isLanguage(params?.lng)
      ? params.lng
      : locale();

  const lookupKey =
    typeof params?.count === "number" ? resolvePluralKey(loc, key, params.count) : key;

  const result = lookupEntry(loc, lookupKey);
  if (result === null) return key;

  if (!params) return result;

  let out = result;
  for (const [k, v] of Object.entries(params)) {
    if (k === "lng") continue;
    out = out.replace(`{${k}}`, String(v));
  }
  return out;
};

/**
 * Initialize locale. Call this during app initialization.
 *
 * Start sequence: read the stored override, drop a value that is not one of
 * the four languages (for example `ja` stored by an earlier version) and
 * delete it, then resolve with the system language list. With nothing stored
 * and no matching system language the result is English (en-US).
 */
export const initLocale = (): Language => {
  if (typeof window === "undefined") {
    return CODE_BY_TAG[resolveLanguage([], null)];
  }

  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LANGUAGE_PREF_KEY);
    if (stored !== null && sanitizeStored(stored) === null) {
      window.localStorage.removeItem(LANGUAGE_PREF_KEY);
      stored = null;
    }
  } catch (e) {
    console.warn("Failed to read language preference:", e);
    stored = null;
  }

  const resolved = CODE_BY_TAG[resolveLanguage(systemLanguageList(), stored)];
  localeValue = resolved;
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("lang", TAG_BY_CODE[resolved]);
  }
  return resolved;
};
