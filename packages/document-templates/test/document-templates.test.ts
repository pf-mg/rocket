import { describe, expect, test } from "bun:test";

import {
  generateSampleData,
  normalizeTemplateRelativePath,
  parseTemplateManifest,
  renderMarkdown,
  renderTemplate,
  sanitizeCss,
  sanitizeTemplateHtml,
  validateTemplateData,
  validateTemplateFiles,
  type TemplateManifest,
} from "../src/index.ts";

function validManifest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    slug: "relatorio-mensal",
    name: "Relatório Mensal",
    description: "Relatório executivo mensal.",
    kind: "document",
    language: "pt-BR",
    tags: ["relatório", "mensal"],
    render: {
      layout: "layout.html",
      styles: ["styles/template.css"],
      assets: ["assets/logo.svg"],
      sampleData: "examples/sample.json",
    },
    slots: {
      title: { type: "text", label: "Título", required: true },
      summary: { type: "markdown", label: "Resumo" },
      sections: {
        type: "list",
        label: "Seções",
        item: {
          type: "object",
          fields: {
            heading: { type: "text", required: true },
            body: { type: "markdown" },
            table: { type: "table", columns: ["Indicador", "Meta"] },
          },
        },
      },
    },
    instructions: "instructions.md",
    generation: { whenToUse: "Relatórios mensais.", output: "pdf" },
    ...overrides,
  };
}

describe("template paths", () => {
  test("normalizes safe relative paths", () => {
    expect(normalizeTemplateRelativePath("styles\\template.css")).toBe("styles/template.css");
    expect(normalizeTemplateRelativePath("./assets/logo.svg")).toBe("assets/logo.svg");
  });

  test("rejects traversal, absolute paths, drives and Windows devices", () => {
    for (const value of ["../secret", "/etc/passwd", "C:\\secret", "assets/CON", "assets/file.", "assets/a:b"]) {
      expect(() => normalizeTemplateRelativePath(value)).toThrow();
    }
  });
});

describe("manifest validation", () => {
  test("accepts a valid document manifest and applies defaults", () => {
    const parsed = parseTemplateManifest(validManifest());
    expect(parsed.issues.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(parsed.manifest?.page).toMatchObject({ size: "A4", orientation: "portrait" });
    expect(parsed.manifest?.render.maxPages).toBe(30);
  });

  test("rejects invalid slugs, missing slots and bad paths", () => {
    const parsed = parseTemplateManifest(validManifest({
      slug: "Relatório Mensal",
      slots: {},
      render: { layout: "../layout.html", sampleData: "sample.json" },
    }));
    const codes = parsed.issues.map((entry) => entry.code);
    expect(parsed.manifest).toBeNull();
    expect(codes).toContain("invalid_slug");
    expect(codes).toContain("missing_slots");
    expect(codes).toContain("invalid_path");
  });

  test("accepts html slots for pre-rendered blocks", () => {
    const parsed = parseTemplateManifest(validManifest({
      slots: {
        title: { type: "text", label: "Título", required: true },
        block: { type: "html", label: "Tabela pronta" },
      },
    }));
    expect(parsed.issues.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(parsed.manifest?.slots.block.type).toBe("html");
  });

  test("checks declared files", () => {
    const parsed = parseTemplateManifest(validManifest());
    expect(parsed.manifest).not.toBeNull();
    const issues = validateTemplateFiles(parsed.manifest!, ["layout.html", "instructions.md", "examples/sample.json", "styles/template.css"]);
    expect(issues.map((entry) => entry.code)).toContain("missing_file");
  });
});

describe("template data", () => {
  test("validates required slots and types", () => {
    const parsed = parseTemplateManifest(validManifest());
    expect(parsed.manifest).not.toBeNull();
    const issues = validateTemplateData(parsed.manifest!, {
      summary: 42,
      sections: [{ body: "texto" }],
    });
    expect(issues.some((entry) => entry.code === "missing_required_slot" && entry.slot === "title")).toBe(true);
    expect(issues.some((entry) => entry.code === "invalid_slot_value" && entry.slot === "summary")).toBe(true);
    expect(issues.some((entry) => entry.code === "missing_required_slot" && entry.slot === "sections[0].heading")).toBe(true);
  });

  test("generated sample data satisfies the manifest", () => {
    const parsed = parseTemplateManifest(validManifest());
    expect(parsed.manifest).not.toBeNull();
    const data = generateSampleData(parsed.manifest!);
    expect(validateTemplateData(parsed.manifest!, data).filter((entry) => entry.severity === "error")).toEqual([]);
  });
});

describe("markdown", () => {
  test("renders the supported subset and strips external links", () => {
    const html = renderMarkdown("# Título\n\n**forte** e `código`.\n\n- um\n- dois\n\n[externo](https://example.com) [interno](#ancora)");
    expect(html).toContain("<h1>Título</h1>");
    expect(html).toContain("<strong>forte</strong>");
    expect(html).toContain("<code>código</code>");
    expect(html).toContain("<ul><li>um</li><li>dois</li></ul>");
    expect(html).toContain("externo");
    expect(html).not.toContain("https://example.com");
    expect(html).toContain('href="#ancora"');
  });
});

describe("rendering and sanitization", () => {
  const manifest = (() => {
    const parsed = parseTemplateManifest(validManifest());
    if (!parsed.manifest) throw new Error("test manifest is invalid");
    return parsed.manifest as TemplateManifest;
  })();

  test("renders slots, each blocks, markdown, tables and assets", () => {
    const result = renderTemplate({
      manifest,
      layout: `
        <!doctype html>
        <html><head><link rel="stylesheet" href="styles/template.css"></head>
        <body>
          <section class="ow-page"><h1>{{title}}</h1><div>{{{summary}}}</div></section>
          {{#each sections}}
          <section class="ow-page"><h2>{{heading}}</h2>{{{body}}}{{#if table}}{{{table}}}{{/if}}</section>
          {{/each}}
          <img src="assets/logo.svg" alt="logo">
          <img src="https://example.com/tracker.png" alt="tracker">
          <script>alert(1)</script>
          <button onclick="alert(2)">x</button>
        </body></html>
      `,
      styles: [{ path: "styles/template.css", content: ".logo { background: url(assets/logo.svg); }" }],
      assets: {
        "assets/logo.svg": { data: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", mime: "image/svg+xml" },
      },
      data: {
        title: "Relatório <UGE>",
        summary: "Resumo **forte**",
        sections: [
          { heading: "Operações", body: "Texto", table: { columns: ["Indicador", "Meta"], rows: [["Volume", "10"]] } },
        ],
      },
    });

    expect(result.pages).toBe(2);
    expect(result.html).toContain("Relatório &lt;UGE&gt;");
    expect(result.html).toContain("<strong>forte</strong>");
    expect(result.html).toContain("<h2>Operações</h2>");
    expect(result.html).toContain("<table class=\"ow-table\">");
    expect(result.html).toContain("data:image/svg+xml");
    expect(result.html).not.toContain("alert(1)");
    expect(result.html).not.toContain("onclick");
    expect(result.html).not.toContain("https://example.com/tracker.png");
    expect(result.html).toContain(".logo { background: url(\"data:image/svg+xml");
    expect(result.html).toContain("@page { size: A4 portrait; margin: 18mm 18mm 18mm 18mm; }");
  });

  test("renders html slots raw and sanitizes scripts", () => {
    const parsed = parseTemplateManifest(validManifest({
      slots: {
        title: { type: "text", label: "Título", required: true },
        block: { type: "html", label: "Bloco" },
      },
    }));
    if (!parsed.manifest) throw new Error("test manifest is invalid");
    const result = renderTemplate({
      manifest: parsed.manifest,
      layout: '<section class="ow-page">{{title}}{{block}}</section>',
      data: {
        title: "Título",
        block: '<div class="ok"><p>Oi</p><script>alert(1)</script></div>',
      },
    });
    expect(result.html).toContain('<div class="ok"><p>Oi</p></div>');
    expect(result.html).not.toContain("script");
    expect(result.html).not.toContain("alert(1)");
  });

  test("highlights declared slots only in preview mode and never inside attributes", () => {
    const layout = '<h1 title="{{title}}">{{title}}</h1><div>{{{summary}}}</div><img src="assets/logo.svg" alt="{{title}}">';
    const data = { title: "Relatório <UGE>", summary: "Resumo **forte**" };
    const highlighted = renderTemplate({ manifest, layout, data, highlightSlots: true });

    expect(highlighted.html).toContain('data-ow-slot="title"');
    expect(highlighted.html).toContain('data-ow-label="Título"');
    expect(highlighted.html).toContain("ow-field-block");
    expect(highlighted.html).toContain("ow-field:hover");
    expect(highlighted.html).toContain("<strong>forte</strong>");
    expect(highlighted.html).not.toContain('title="<span');
    expect(highlighted.html).not.toContain('alt="<span');
    expect(highlighted.html).toMatch(/alt="Relatório[^"]*UGE[^"]*"/);

    const plain = renderTemplate({ manifest, layout, data });
    expect(plain.html).not.toContain("ow-field");
    expect(plain.html).not.toContain("data-ow-slot");
  });

  test("sanitizes dangerous HTML and CSS", () => {
    const html = sanitizeTemplateHtml('<div onclick="x()"><script>x()</script><a href="https://x">x</a><style>@import "x"; .a{background:url(https://x)}</style><p>ok</p></div>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("https://x");
    expect(html).not.toContain("@import");
    expect(html).toContain("<p>ok</p>");
    expect(sanitizeCss("body{background:url(javascript:alert(1))}")).not.toContain("javascript");
  });
});
