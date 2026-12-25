import { describe, expect, test } from "bun:test";

import {
  renderHighlightedMarkdownHtml,
  renderMarkdownHtml,
} from "../src/components/markdown/markdown-primitive";

describe("chat text", () => {
  test("clock times and ratios are not turned into emoji", async () => {
    const text = "Reunião às 14:18:07, razão 2:1:3 e escala 2:100:3";
    expect(renderMarkdownHtml(text)).toContain(text);
    expect(await renderHighlightedMarkdownHtml(text)).toContain(text);
  });

  test("standalone shortcodes still render as emoji", async () => {
    expect(renderMarkdownHtml("Pronto :tada:")).toContain("Pronto 🎉");
    expect(await renderHighlightedMarkdownHtml("Pronto :tada:")).toContain("Pronto 🎉");
  });

  test("single newlines stay line breaks in chat but not in file previews", async () => {
    const text = "Rua A, 10\nCentro";
    expect(renderMarkdownHtml(text)).toMatch(/Rua A, 10<br\s*\/?>\s*Centro/);
    expect(await renderHighlightedMarkdownHtml(text)).toMatch(/Rua A, 10<br\s*\/?>\s*Centro/);
    expect(renderMarkdownHtml(text, "surface")).not.toContain("<br");
  });
});
