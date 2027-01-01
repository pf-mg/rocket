/**
 * Language resolution of the Rocket app (spec: language-theme-standardization).
 *
 * Pure functions, no DOM and no storage. The same four languages are shared
 * with the other tools, identified by BCP 47 tags. This app keeps shorter
 * internal codes (`en`, `pt-BR`, `es`, `zh`), mapped in one table below.
 */

export const SUPPORTED_LANGUAGES = ["en-US", "pt-BR", "es-ES", "zh-CN"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];
export const FALLBACK_LANGUAGE: SupportedLanguage = "en-US";

/** Internal codes of this app. */
export const APP_LANGUAGE_CODES = ["en", "pt-BR", "es", "zh"] as const;
export type AppLanguageCode = (typeof APP_LANGUAGE_CODES)[number];

/** Internal code to shared tag. */
export const TAG_BY_CODE: Record<AppLanguageCode, SupportedLanguage> = {
  en: "en-US",
  "pt-BR": "pt-BR",
  es: "es-ES",
  zh: "zh-CN",
};

/** Shared tag to internal code. */
export const CODE_BY_TAG: Record<SupportedLanguage, AppLanguageCode> = {
  "en-US": "en",
  "pt-BR": "pt-BR",
  "es-ES": "es",
  "zh-CN": "zh",
};

const TAG_BY_SUBTAG: Record<string, SupportedLanguage> = {
  en: "en-US",
  pt: "pt-BR",
  es: "es-ES",
  zh: "zh-CN",
};

const isSupportedTag = (value: unknown): value is SupportedLanguage =>
  typeof value === "string" && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);

/** Map one BCP 47 tag to a supported language by its language subtag, or null. */
export function matchTag(tag: string): SupportedLanguage | null {
  if (typeof tag !== "string") return null;
  const subtag = tag.trim().split(/[-_]/)[0]?.toLowerCase() ?? "";
  if (!/^[a-z]{2,3}$/.test(subtag)) return null;
  return Object.prototype.hasOwnProperty.call(TAG_BY_SUBTAG, subtag) ? TAG_BY_SUBTAG[subtag] : null;
}

/** Language derived from the system list alone. */
export function systemLanguage(systemList: readonly string[]): SupportedLanguage {
  for (const tag of systemList) {
    const match = matchTag(tag);
    if (match) return match;
  }
  return FALLBACK_LANGUAGE;
}

/** Accepts a stored shared tag or an internal code; anything else is dropped. */
export function sanitizeStored(stored: string | null | undefined): SupportedLanguage | null {
  if (typeof stored !== "string") return null;
  if (isSupportedTag(stored)) return stored;
  if ((APP_LANGUAGE_CODES as readonly string[]).includes(stored)) {
    return TAG_BY_CODE[stored as AppLanguageCode];
  }
  return null;
}

/** Effective language: stored override if valid, else the system language. */
export function resolveLanguage(
  systemList: readonly string[],
  stored: string | null | undefined,
): SupportedLanguage {
  return sanitizeStored(stored) ?? systemLanguage(systemList);
}

/** What to write after a user selection: the value to store, or null to delete. */
export function languageToStore(
  selected: SupportedLanguage,
  systemList: readonly string[],
): SupportedLanguage | null {
  return selected === systemLanguage(systemList) ? null : selected;
}
