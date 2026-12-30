/** @jsxImportSource react */
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LANGUAGE_OPTIONS } from "../src/i18n";
import { LanguageBadge } from "../src/react-app/domains/settings/appearance/language-badge";
import { LanguageSection } from "../src/react-app/domains/settings/appearance/language-section";

describe("language setting", () => {
  test("lists the four options with code, flag and native name", () => {
    expect(LANGUAGE_OPTIONS.map((o) => [o.code, o.flag, o.nativeName])).toEqual([
      ["EN-US", "us", "English"],
      ["PT-BR", "br", "Português (Brasil)"],
      ["ES-ES", "es", "Español"],
      ["ZH-CN", "cn", "中文 (简体)"],
    ]);
  });

  for (const option of LANGUAGE_OPTIONS) {
    test(`badge of ${option.code} uses an image with empty alt, not emoji`, () => {
      const html = renderToStaticMarkup(<LanguageBadge language={option.value} showName />);
      expect(html).toContain(`<img src="/flags/${option.flag}.svg" alt=""`);
      expect(html).toContain(option.code);
      expect(html).toContain(option.nativeName);
      expect(html).not.toMatch(/[\u{1F1E6}-\u{1F1FF}]/u);
      expect(existsSync(new URL(`../public/flags/${option.flag}.svg`, import.meta.url))).toBe(true);
    });
  }

  test("the closed selector shows the badge of the current language", () => {
    const html = renderToStaticMarkup(<LanguageSection busy={false} language="es" setLanguage={() => {}} />);
    expect(html).toContain("ES-ES");
    expect(html).toContain("/flags/es.svg");
  });
});
