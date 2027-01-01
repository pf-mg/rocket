import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { LANGUAGES, LANGUAGE_OPTIONS } from "../src/i18n";
import { APP_LANGUAGE_CODES, SUPPORTED_LANGUAGES, TAG_BY_CODE } from "../src/i18n/resolve";
import en from "../src/i18n/locales/en";
import es from "../src/i18n/locales/es";
import ptBR from "../src/i18n/locales/pt-BR";
import zh from "../src/i18n/locales/zh";

/**
 * Feature: language-theme-standardization, Property 1: Locale parity.
 * Validates: Requirements 1.3, 1.5, 1.7, 9.1, 9.2, 9.3.
 *
 * `es` and `zh` were never completed: they lack about 2,950 of the 4,138 keys
 * of `en` and fall back to English at runtime. Until a translation pass fills
 * them, the count of missing keys may only go down (KNOWN_MISSING). Set
 * ROCKET_I18N_STRICT=1 to require full parity.
 */
const KNOWN_MISSING: Record<string, number> = { "pt-BR": 0, es: 2952, zh: 2971 };
const STRICT = process.env.ROCKET_I18N_STRICT === "1";

const locales: Record<string, Record<string, string>> = { "pt-BR": ptBR, es, zh };
// `{{name}}` is example text for the user (prompt variables), not a placeholder.
const PLACEHOLDER = /(?<!\{)\{[A-Za-z0-9_.]+\}(?!\})/g;
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

const placeholders = (value: string) => [...new Set(value.match(PLACEHOLDER) ?? [])].sort();
const enKeys = new Set(Object.keys(en));
const enPlaceholdersForKey = (key: string): string[] | null => {
  if (enKeys.has(key)) return placeholders(en[key]);
  const base = key.replace(PLURAL_SUFFIX, "");
  const variants = [...enKeys].filter((k) => k === base || k.replace(PLURAL_SUFFIX, "") === base);
  return variants.length ? placeholders(en[variants[0]]) : null;
};

describe("locale parity", () => {
  test("only the four supported languages exist", () => {
    const files = readdirSync(new URL("../src/i18n/locales", import.meta.url))
      .filter((name) => name.endsWith(".ts") && name !== "index.ts")
      .map((name) => name.replace(/\.ts$/, ""))
      .sort();
    expect(files).toEqual([...APP_LANGUAGE_CODES].sort());
    expect([...LANGUAGES].sort()).toEqual([...APP_LANGUAGE_CODES].sort());
    expect(LANGUAGE_OPTIONS.map((option) => option.tag)).toEqual([...SUPPORTED_LANGUAGES]);
    expect(LANGUAGE_OPTIONS.map((option) => TAG_BY_CODE[option.value])).toEqual([...SUPPORTED_LANGUAGES]);
  });

  for (const [code, dict] of Object.entries(locales)) {
    describe(code, () => {
      test("has no key that en lacks (allowing plural-less variants)", () => {
        const orphans = Object.keys(dict).filter((key) => enPlaceholdersForKey(key) === null);
        expect(orphans).toEqual([]);
      });

      test("keeps the placeholders of the en key", () => {
        const changed = Object.keys(dict).filter((key) => {
          const expected = enPlaceholdersForKey(key);
          return expected !== null && placeholders(dict[key]).join("|") !== expected.join("|");
        });
        expect(changed).toEqual([]);
      });

      test("plural variants include the _other form", () => {
        const bases = new Set(
          Object.keys(dict).filter((key) => key.endsWith("_one")).map((key) => key.replace(PLURAL_SUFFIX, "")),
        );
        const missing = [...bases].filter((base) => !(`${base}_other` in dict) && !(base in dict));
        expect(missing).toEqual([]);
      });

      test("missing keys do not grow (or are zero in strict mode)", () => {
        const missing = [...enKeys].filter((key) => {
          if (key in dict) return false;
          const base = key.replace(PLURAL_SUFFIX, "");
          return !(base in dict && PLURAL_SUFFIX.test(key)); // plural-less locales use the bare key
        });
        expect(missing.length).toBeLessThanOrEqual(STRICT ? 0 : KNOWN_MISSING[code]);
      });
    });
  }
});
