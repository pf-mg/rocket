import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { LANGUAGE_PREF_KEY, currentLanguageTag, initLocale, setLocale } from "../src/i18n";

/** Validates: Requirements 2.5, 2.6, 3.1, 3.2, 3.4, 3.6, 5.4. */
const g = globalThis as Record<string, unknown>;
let store: Map<string, string>;
let lang: string | null;

const setSystem = (languages: string[]) => {
  Object.defineProperty(globalThis, "navigator", { value: { languages, language: languages[0] }, configurable: true });
};

beforeEach(() => {
  store = new Map();
  lang = null;
  g.window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
  g.document = { documentElement: { setAttribute: (_: string, v: string) => (lang = v) } };
});

afterEach(() => {
  delete g.window;
  delete g.document;
});

describe("language wiring", () => {
  test("first start follows the system language and stores nothing", () => {
    setSystem(["es-MX", "en-US"]);
    expect(initLocale()).toBe("es");
    expect(lang).toBe("es-ES");
    expect(currentLanguageTag()).toBe("es-ES");
    expect(store.size).toBe(0);
  });

  test("an unsupported system language falls back to en-US", () => {
    setSystem(["de-DE"]);
    expect(initLocale()).toBe("en");
    expect(lang).toBe("en-US");
  });

  test("a choice equal to the system is not stored; a different one is", () => {
    setSystem(["pt-PT"]);
    initLocale();
    setLocale("pt-BR");
    expect(store.has(LANGUAGE_PREF_KEY)).toBe(false);
    setLocale("zh");
    expect(store.get(LANGUAGE_PREF_KEY)).toBe("zh");
    expect(lang).toBe("zh-CN");
    expect(initLocale()).toBe("zh");
    setLocale("pt-BR");
    expect(store.has(LANGUAGE_PREF_KEY)).toBe(false);
  });

  for (const removed of ["ja", "th", "ru", "fr", "ca", "vi"]) {
    test(`a stored ${removed} is deleted and the system language is used`, () => {
      setSystem(["pt-BR"]);
      store.set(LANGUAGE_PREF_KEY, removed);
      expect(initLocale()).toBe("pt-BR");
      expect(store.has(LANGUAGE_PREF_KEY)).toBe(false);
    });
  }
});
