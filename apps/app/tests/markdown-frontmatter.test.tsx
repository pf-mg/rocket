/** @jsxImportSource react */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { splitMarkdownFrontmatter } from "../src/react-app/domains/session/artifacts/markdown-frontmatter";
import { MarkdownPreview } from "../src/react-app/domains/session/artifacts/preview";

const YAML = 'tipo: receita\nversão: v2 (com cobertura)\nup:\n  - "[[Caderno_de_receitas]]"';
const BODY = "# Bolo de cenoura\n\nMisture tudo.\n\n---\n\nAsse por 40 minutos.\n";

describe("splitMarkdownFrontmatter", () => {
  test("separates the leading YAML block and keeps later rules in the body", () => {
    expect(splitMarkdownFrontmatter(`---\n${YAML}\n---\n${BODY}`)).toEqual({ frontmatter: YAML, body: BODY });
  });

  test("accepts CRLF, a BOM, comments and a block that ends the file", () => {
    expect(splitMarkdownFrontmatter("\uFEFF---\r\n# nota\r\ntipo: receita\r\n---\r\n# Bolo")).toEqual({
      frontmatter: "# nota\r\ntipo: receita",
      body: "# Bolo",
    });
    expect(splitMarkdownFrontmatter("---\ntipo: receita\n---")).toEqual({ frontmatter: "tipo: receita", body: "" });
    expect(splitMarkdownFrontmatter("---\n---\n# Bolo")).toEqual({ frontmatter: "", body: "# Bolo" });
  });

  test("leaves documents without frontmatter untouched", () => {
    for (const content of [
      BODY,
      "---\n\nUm parágrafo entre linhas.\n\n---\n\nFim.",
      "---\n- item: um\n---\n",
      "---\ntipo: sem fechamento\n",
      `Introdução\n\n---\n${YAML}\n---\n`,
    ]) {
      expect(splitMarkdownFrontmatter(content)).toEqual({ frontmatter: null, body: content });
    }
  });
});

describe("MarkdownPreview frontmatter", () => {
  test("shows properties collapsed instead of as a rule and a heading", () => {
    const html = renderToStaticMarkup(<MarkdownPreview content={`---\n${YAML}\n---\n# Bolo de cenoura\n`} />);
    expect(html).toContain("<details data-openwork-markdown-frontmatter");
    expect(html).not.toContain("<details open");
    expect(html).toContain("[[Caderno_de_receitas]]");
    expect(html).not.toContain("<hr");
    expect(html).not.toContain("<h2");
    expect(html).toContain("Bolo de cenoura</h1>");
  });

  test("omits the properties block when there is no frontmatter", () => {
    expect(renderToStaticMarkup(<MarkdownPreview content={BODY} />)).not.toContain("<details");
  });
});
