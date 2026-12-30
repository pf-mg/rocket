import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import {
  CODE_BY_TAG,
  FALLBACK_LANGUAGE,
  SUPPORTED_LANGUAGES,
  TAG_BY_CODE,
  languageToStore,
  matchTag,
  resolveLanguage,
  sanitizeStored,
  systemLanguage,
  type SupportedLanguage,
} from "../src/i18n/resolve";

const RUNS = { numRuns: 200 };

const supported = fc.constantFrom(...SUPPORTED_LANGUAGES);
const knownTag = fc.constantFrom(
  "en", "en-US", "en-GB", "pt", "pt-PT", "pt-BR", "es", "es-MX", "es-ES", "zh", "zh-TW", "zh-HK", "zh-Hant", "zh-CN",
);
const otherTag = fc.constantFrom("ja", "fr-CA", "ru", "th", "vi", "ca", "de", "", "x", "--", "123", "und");
const tagList = fc.array(fc.oneof(knownTag, otherTag, fc.string({ maxLength: 8 })), { maxLength: 8 });
const storedValue = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  supported,
  fc.constantFrom("en", "es", "zh", "ja", "vi", "th", "fr", "ca", "ru", ""),
  fc.string({ maxLength: 8 }),
);

describe("Feature: language-theme-standardization", () => {
  test("Property 2: language resolution", () => {
    // **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 3.3, 3.6, 5.4**
    fc.assert(
      fc.property(tagList, storedValue, (list, stored) => {
        const result = resolveLanguage(list, stored);
        expect(SUPPORTED_LANGUAGES).toContain(result);

        const override = sanitizeStored(stored);
        if (override) {
          expect(result).toBe(override);
          return;
        }
        const first = list.map(matchTag).find((m) => m !== null);
        expect(result).toBe(first ?? FALLBACK_LANGUAGE);
      }),
      RUNS,
    );
  });

  test("region variants match by language subtag", () => {
    expect(matchTag("pt-PT")).toBe("pt-BR");
    expect(matchTag("en-GB")).toBe("en-US");
    expect(matchTag("es-MX")).toBe("es-ES");
    expect(matchTag("zh-TW")).toBe("zh-CN");
    expect(matchTag("ja")).toBeNull();
    expect(matchTag("")).toBeNull();
    expect(systemLanguage([])).toBe("en-US");
    expect(systemLanguage(["ja", "fr", "es-AR"])).toBe("es-ES");
  });

  test("a stored value of a removed language is dropped", () => {
    for (const removed of ["ja", "vi", "th", "fr", "ca", "ru"]) {
      expect(sanitizeStored(removed)).toBeNull();
      expect(resolveLanguage(["pt-BR"], removed)).toBe("pt-BR");
    }
  });

  test("internal codes map to the shared tags and back", () => {
    for (const [code, tag] of Object.entries(TAG_BY_CODE)) {
      expect(CODE_BY_TAG[tag]).toBe(code);
      expect(sanitizeStored(code)).toBe(tag);
    }
  });

  test("Property 3: a language selection stores only a difference", () => {
    // **Validates: Requirements 3.1, 3.2, 5.4**
    fc.assert(
      fc.property(supported, tagList, (selected: SupportedLanguage, list) => {
        const stored = languageToStore(selected, list);
        if (selected === systemLanguage(list)) {
          expect(stored).toBeNull();
        } else {
          expect(stored).toBe(selected);
        }
        expect(resolveLanguage(list, stored)).toBe(selected);
      }),
      RUNS,
    );
  });
});
