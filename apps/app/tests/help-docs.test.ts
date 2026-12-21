import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

import {
  getHelpArticle,
  getHelpBundle,
  getHelpSections,
  helpArticleRoute,
  helpSitePageUrl,
  resolveHelpLocale,
  searchHelpArticles,
} from "../src/react-app/domains/help/help-docs";

describe("bundled user docs", () => {
  test("has matching articles in pt-BR and English", () => {
    const pt = getHelpBundle("pt-BR").articles.map((article) => article.slug).sort();
    const en = getHelpBundle("en").articles.map((article) => article.slug).sort();
    expect(pt.length).toBeGreaterThanOrEqual(10);
    expect(en).toEqual(pt);
  });

  test("returns sections in configured order", () => {
    const sections = getHelpSections("pt-BR");
    expect(sections[0]?.title).toBe("Instalação");
    expect(sections[0]?.articles[0]?.slug).toBe("instalar/visao-geral");
    const start = sections.find((section) => section.title === "Comece aqui");
    expect(start?.articles[0]?.slug).toBe("comecar/visao-geral");
  });

  test("renders internal doc links as in-app help routes", () => {
    const article = getHelpArticle("pt-BR", "comecar/visao-geral");
    expect(article).not.toBeNull();
    expect(article?.html).toContain('href="/help/comecar/primeira-tarefa"');
    expect(article?.html).not.toContain("doc:");
  });

  test("searches both languages without accents", () => {
    const ptResults = searchHelpArticles("pt-BR", "configurar pleiades");
    expect(ptResults.some((result) => result.article.slug === "configurar/pleiades")).toBe(true);
    const enResults = searchHelpArticles("en", "document template");
    expect(enResults.some((result) => result.article.slug === "recursos/modelos-de-documentos")).toBe(true);
  });

  test("builds site URLs with pt-BR at the root and English under /en/", () => {
    expect(helpSitePageUrl("pt-BR", "configurar/pleiades")).toBe(
      "https://pf-mg.github.io/rocket/configurar/pleiades/",
    );
    expect(helpSitePageUrl("en", "configurar/pleiades")).toBe(
      "https://pf-mg.github.io/rocket/en/configurar/pleiades/",
    );
    expect(helpSitePageUrl("pt-BR")).toBe("https://pf-mg.github.io/rocket/");
  });

  test("maps app locales to bundled docs with English fallback", () => {
    expect(resolveHelpLocale("pt-BR")).toBe("pt-BR");
    expect(resolveHelpLocale("en")).toBe("en");
    expect(resolveHelpLocale("es")).toBe("en");
    expect(getHelpBundle("pt-BR").dir).toBe("ltr");
    expect(helpArticleRoute("comecar/visao-geral")).toBe("/help/comecar/visao-geral");
  });

  test("declares future locale metadata, including RTL for Arabic", () => {
    const locales = JSON.parse(readFileSync(new URL("../../../docs/usuario/locales.json", import.meta.url), "utf8"));
    const arabic = locales.locales.find((locale: { id: string }) => locale.id === "ar");
    expect(arabic.dir).toBe("rtl");
    expect(arabic.enabled).toBe(false);
    expect(locales.locales.filter((locale: { enabled: boolean }) => locale.enabled).map((locale: { id: string }) => locale.id)).toEqual(["pt-BR", "en"]);
  });
});
