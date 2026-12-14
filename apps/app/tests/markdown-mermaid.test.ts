import { describe, expect, test } from "bun:test";

import {
  renderHighlightedMarkdownHtml,
  renderMarkdownHtml,
  type MarkdownPresentation,
} from "../src/components/markdown/markdown-primitive";
import { getArtifactType, isMarkdownPreviewSupported } from "../src/lib/artifacts";
import {
  GRAPHVIZ_LIMITS,
  graphvizRenderOptions,
  guardGraphvizSource,
  guardMermaidSource,
  diagramArtifactPaths,
  isSafeMermaidSvgReference,
  MERMAID_LIMITS,
  mermaidArtifactPaths,
  mermaidConfigForTheme,
  mermaidExportFileName,
  mermaidSvgIntrinsicSize,
  normalizeCssEscapes,
  renderGraphvizSource,
  renderMermaidSource,
  type GraphvizRuntime,
  type MermaidRuntime,
} from "../src/components/markdown/mermaid";

const SOURCE = "flowchart LR\n  Start[Start] --> Finish[Finish]";
const MARKDOWN = `\`\`\`mermaid\n${SOURCE}\n\`\`\``;
const GRAPHVIZ_SOURCE = 'digraph { rankdir=LR; A [label="Start"]; B [label="Finish"]; A -> B; }';
const GRAPHVIZ_MARKDOWN = `\`\`\`dot\n${GRAPHVIZ_SOURCE}\n\`\`\``;

describe("Mermaid Markdown placeholders", () => {
  test("parses Mermaid fences into inert source fallbacks for chat and artifact surfaces", async () => {
    const presentations: MarkdownPresentation[] = ["chat", "surface"];
    for (const presentation of presentations) {
      const fallback = renderMarkdownHtml(MARKDOWN, presentation);
      const highlighted = await renderHighlightedMarkdownHtml(MARKDOWN, presentation);

      for (const html of [fallback, highlighted]) {
        expect(html).toContain('data-openwork-diagram="mermaid"');
        expect(html).toContain("data-openwork-diagram-source");
        expect(html).toContain("data-openwork-diagram-view=\"rendered\"");
        expect(html).toContain("data-openwork-diagram-export");
        expect(html).toContain("data-openwork-diagram-save");
        expect(html).toContain("data-openwork-diagram-copy");
        expect(html).toContain("data-openwork-diagram-download=\"png\"");
        expect(html).toContain("data-openwork-diagram-download=\"svg\"");
        expect(html).toContain("Start[Start] --&gt; Finish[Finish]");
        expect(html).not.toContain("<svg");
      }
    }
  });

  test("parses GraphViz fences into the same diagram block", async () => {
    const presentations: MarkdownPresentation[] = ["chat", "surface"];
    for (const presentation of presentations) {
      const fallback = renderMarkdownHtml(GRAPHVIZ_MARKDOWN, presentation);
      const highlighted = await renderHighlightedMarkdownHtml(GRAPHVIZ_MARKDOWN, presentation);

      for (const html of [fallback, highlighted]) {
        expect(html).toContain('data-openwork-diagram="graphviz"');
        expect(html).toContain("data-openwork-diagram-source");
        expect(html).toContain("data-openwork-diagram-view=\"rendered\"");
        expect(html).toContain("data-openwork-diagram-export");
        expect(html).toContain("data-openwork-diagram-save");
        expect(html).toContain("data-openwork-diagram-copy");
        expect(html).toContain('class="language-dot"');
        expect(html).not.toContain("<svg");
      }
    }
  });

  test("leaves non-diagram fences on the existing code path", () => {
    const html = renderMarkdownHtml("```ts\nconst diagram = false;\n```");
    expect(html).toContain("data-openwork-code-block");
    expect(html).not.toContain("data-openwork-diagram");
  });

  test("accepts Mermaid language aliases and unlabeled Mermaid sources", async () => {
    for (const lang of ["mermaid", "mermaidjs", "mermaid.js", "mermaid-js", "mmd"]) {
      const markdown = `\`\`\`${lang}\n${SOURCE}\n\`\`\``;
      expect(renderMarkdownHtml(markdown)).toContain('data-openwork-diagram="mermaid"');
      expect(await renderHighlightedMarkdownHtml(markdown)).toContain('data-openwork-diagram="mermaid"');
    }

    for (const lang of ["", "text", "plaintext"]) {
      const markdown = `\`\`\`${lang}\n${SOURCE}\n\`\`\``;
      expect(renderMarkdownHtml(markdown)).toContain('data-openwork-diagram="mermaid"');
      expect(await renderHighlightedMarkdownHtml(markdown)).toContain('data-openwork-diagram="mermaid"');
    }

    const regularText = renderMarkdownHtml("```text\nconst graph = new Map();\n```");
    expect(regularText).toContain("data-openwork-code-block");
    expect(regularText).not.toContain("data-openwork-diagram");
  });

  test("accepts GraphViz language aliases and unlabeled DOT sources", async () => {
    for (const lang of ["dot", "graphviz", "gv"]) {
      const markdown = `\`\`\`${lang}\n${GRAPHVIZ_SOURCE}\n\`\`\``;
      expect(renderMarkdownHtml(markdown)).toContain('data-openwork-diagram="graphviz"');
      expect(await renderHighlightedMarkdownHtml(markdown)).toContain('data-openwork-diagram="graphviz"');
    }

    for (const lang of ["", "text", "plaintext"]) {
      const markdown = `\`\`\`${lang}\n${GRAPHVIZ_SOURCE}\n\`\`\``;
      expect(renderMarkdownHtml(markdown)).toContain('data-openwork-diagram="graphviz"');
      expect(await renderHighlightedMarkdownHtml(markdown)).toContain('data-openwork-diagram="graphviz"');
    }

    for (const text of ["graph theory studies networks", "digraph without braces"]) {
      const prose = renderMarkdownHtml(`\`\`\`text\n${text}\n\`\`\``);
      expect(prose).toContain("data-openwork-code-block");
      expect(prose).not.toContain("data-openwork-diagram");
    }
  });

  test("classifies standalone diagram sources as a Markdown artifact", () => {
    expect(getArtifactType("diagrams/architecture.mmd")).toBe("markdown");
    expect(isMarkdownPreviewSupported("mmd")).toBe(true);
    expect(getArtifactType("diagrams/evidence.gv")).toBe("markdown");
    expect(getArtifactType("diagrams/relationships.dot")).toBe("markdown");
    expect(isMarkdownPreviewSupported("gv")).toBe(true);
    expect(isMarkdownPreviewSupported("dot")).toBe(true);
  });
});

describe("Mermaid image export metadata", () => {
  test("reads intrinsic SVG dimensions from width/height or the viewBox", () => {
    expect(mermaidSvgIntrinsicSize('<svg width="640" height="360"></svg>')).toEqual({ width: 640, height: 360 });
    expect(mermaidSvgIntrinsicSize('<svg width="640px" height="360px"></svg>')).toEqual({ width: 640, height: 360 });
    expect(mermaidSvgIntrinsicSize('<svg width="100%" height="100%" viewBox="0 0 1200 800"></svg>')).toEqual({ width: 1200, height: 800 });
    expect(mermaidSvgIntrinsicSize('<svg viewBox="0,0,320,240"></svg>')).toEqual({ width: 320, height: 240 });
    expect(mermaidSvgIntrinsicSize('<svg width="187pt" height="44pt"></svg>')).toEqual({ width: 187 * (4 / 3), height: 44 * (4 / 3) });
    expect(mermaidSvgIntrinsicSize("<svg></svg>")).toBeNull();
    expect(mermaidSvgIntrinsicSize('<svg width="0" height="0" viewBox="0 0 0 0"></svg>')).toBeNull();
  });

  test("uses stable PNG and SVG file names per diagram position", () => {
    expect(mermaidExportFileName(1, "png")).toBe("diagram-1.png");
    expect(mermaidExportFileName(3, "svg")).toBe("diagram-3.svg");
    expect(mermaidExportFileName(0, "png")).toBe("diagram-1.png");
  });

  test("groups saved source and rendered files in a unique diagram folder", () => {
    expect(mermaidArtifactPaths(2, new Date("2026-12-03T15:30:45.123Z"), "abc12345")).toEqual({
      directory: "diagrams/mermaid-20261203-153045-2-abc12345",
      source: "diagrams/mermaid-20261203-153045-2-abc12345/diagram.mmd",
      png: "diagrams/mermaid-20261203-153045-2-abc12345/diagram.png",
      svg: "diagrams/mermaid-20261203-153045-2-abc12345/diagram.svg",
    });
    expect(diagramArtifactPaths("graphviz", 1, new Date("2026-12-03T15:30:45.123Z"), "abc12345")).toEqual({
      directory: "diagrams/graphviz-20261203-153045-1-abc12345",
      source: "diagrams/graphviz-20261203-153045-1-abc12345/diagram.gv",
      png: "diagrams/graphviz-20261203-153045-1-abc12345/diagram.png",
      svg: "diagrams/graphviz-20261203-153045-1-abc12345/diagram.svg",
    });
  });
});

describe("Mermaid rendering boundaries", () => {
  test("guards source bytes, nodes, edges, and semicolon-separated statements before loading Mermaid", async () => {
    expect(guardMermaidSource("x".repeat(MERMAID_LIMITS.maxSourceBytes + 1))).toMatchObject({ ok: false, reason: "size" });
    const complex = [
      "flowchart TD",
      ...Array.from({ length: MERMAID_LIMITS.maxNodes + 1 }, (_, index) => `N${index}[Node ${index}]`),
    ].join("\n");
    expect(guardMermaidSource(complex)).toMatchObject({ ok: false, reason: "complexity" });
    const statementHeavy = [
      "flowchart TD",
      ...Array.from({ length: MERMAID_LIMITS.maxStatements }, (_, index) => `statement${index}`),
    ].join(";");
    expect(guardMermaidSource(statementHeavy)).toMatchObject({ ok: false, reason: "complexity" });

    let loads = 0;
    const guarded = await renderMermaidSource(complex, "light", {
      loadRuntime: async () => {
        loads += 1;
        throw new Error("must not load");
      },
    });
    expect(guarded).toEqual({ status: "source", reason: "complexity" });
    expect(await renderMermaidSource(statementHeavy, "light", {
      loadRuntime: async () => {
        loads += 1;
        throw new Error("must not load");
      },
    })).toEqual({ status: "source", reason: "complexity" });
    expect(loads).toBe(0);
  });

  test("rejects directives and resource syntax before loading Mermaid", async () => {
    const unsafeSources = [
      "%%{init: {'theme': 'dark'}}%%\nflowchart LR\nA --> B",
      "%%{config: {'htmlLabels': true}}%%\nflowchart LR\nA --> B",
      "---\nconfig:\n  theme: dark\n---\nflowchart LR\nA --> B",
      "flowchart LR; A --> B; click A callback",
      "flowchart LR\nA[https://example.com/image.svg]",
      "flowchart LR\nA[data:image/svg+xml;base64,AAAA]",
      "flowchart LR\nA[blob:payload]",
      "flowchart LR\nA[file:///tmp/payload]",
      "flowchart LR\nA[javascript:alert(1)]",
      "flowchart LR\nA[ftp://example.com/payload]",
      "flowchart LR\nA[//example.com/payload]",
      String.raw`flowchart LR; A[u\72l(https://example.com/payload)]`,
      String.raw`flowchart LR; A[u\72l(#local-resource)]`,
      String.raw`flowchart LR; A[\68 ttps://example.com/payload]`,
      String.raw`flowchart LR; cl\69 ck A callback`,
      String.raw`%%{\69 nit: {'theme': 'dark'}}%%; flowchart LR; A --> B`,
      "flowchart LR; A[@import 'theme.css']",
      "flowchart LR; A[src=local.svg]",
      "flowchart LR; A[h/**/ttps://example.com/payload]",
    ];
    let loads = 0;

    for (const source of unsafeSources) {
      expect(guardMermaidSource(source)).toMatchObject({ ok: false, reason: "unsafe" });
      expect(await renderMermaidSource(source, "light", {
        loadRuntime: async () => {
          loads += 1;
          throw new Error("must not load");
        },
      })).toEqual({ status: "source", reason: "unsafe" });
    }
    expect(loads).toBe(0);
  });

  test("keeps source for malformed, unavailable, and timed-out renders", async () => {
    const malformedRuntime: MermaidRuntime = {
      initialize: () => undefined,
      render: async () => { throw new Error("bad syntax"); },
    };
    await expect(renderMermaidSource("not-a-diagram", "light", {
      loadRuntime: async () => malformedRuntime,
    })).resolves.toEqual({ status: "source", reason: "invalid" });

    await expect(renderMermaidSource(SOURCE, "light", {
      loadRuntime: async () => { throw new Error("chunk unavailable"); },
    })).resolves.toEqual({ status: "source", reason: "unavailable" });

    const stalledRuntime: MermaidRuntime = {
      initialize: () => undefined,
      render: () => new Promise<{ svg: string }>(() => undefined),
    };
    await expect(renderMermaidSource(SOURCE, "light", {
      loadRuntime: async () => stalledRuntime,
      timeoutMs: 1,
    })).resolves.toEqual({ status: "source", reason: "timeout" });
  });

  test("uses strict theme-specific config with HTML labels disabled", () => {
    const light = mermaidConfigForTheme("light");
    const dark = mermaidConfigForTheme("dark");

    expect(light).toMatchObject({ securityLevel: "strict", htmlLabels: false, startOnLoad: false, theme: "default" });
    expect(light.flowchart).toMatchObject({ htmlLabels: false });
    expect(light.secure).toContain("securityLevel");
    expect(light.secure).toContain("htmlLabels");
    expect(dark.theme).toBe("dark");
  });

  test("allows local SVG fragments but rejects remote-resource and redirect vectors", () => {
    expect(normalizeCssEscapes(String.raw`u\72l(\68 ttps://example.com)`)).toBe("url(https://example.com)");
    expect(isSafeMermaidSvgReference("url(#arrowhead)")).toBe(true);
    expect(isSafeMermaidSvgReference("#local-gradient")).toBe(true);
    expect(isSafeMermaidSvgReference("url(https://example.com/tracker.svg)")).toBe(false);
    expect(isSafeMermaidSvgReference("@import url('//example.com/diagram.css')")).toBe(false);
    expect(isSafeMermaidSvgReference("javascript:location='https://example.com'")).toBe(false);
    expect(isSafeMermaidSvgReference("data:image/svg+xml;base64,AAAA")).toBe(false);
    expect(isSafeMermaidSvgReference(String.raw`background:u\72l(\68 ttps://example.com/tracker.svg)`)).toBe(false);
    expect(isSafeMermaidSvgReference("background:u/**/rl(https://example.com/tracker.svg)")).toBe(false);
  });
});

describe("GraphViz rendering boundaries", () => {
  test("guards source bytes, nodes and edges before loading Graphviz", async () => {
    expect(guardGraphvizSource("x".repeat(GRAPHVIZ_LIMITS.maxSourceBytes + 1))).toMatchObject({ ok: false, reason: "size" });
    const complex = [
      "digraph {",
      ...Array.from({ length: GRAPHVIZ_LIMITS.maxNodes + 1 }, (_, index) => `N${index} [label="Node ${index}"];`),
      "}",
    ].join("\n");
    expect(guardGraphvizSource(complex)).toMatchObject({ ok: false, reason: "complexity" });

    let loads = 0;
    expect(await renderGraphvizSource(complex, "light", {
      loadRuntime: async () => {
        loads += 1;
        throw new Error("must not load");
      },
    })).toEqual({ status: "source", reason: "complexity" });
    expect(loads).toBe(0);
  });

  test("rejects external resources and unsafe attributes before loading Graphviz", async () => {
    const unsafeSources = [
      'digraph { A [image="https://example.com/a.png"]; }',
      'digraph { A [href="javascript:alert(1)"]; }',
      'digraph { A [shapefile="payload"]; }',
      'digraph { graph [stylesheet="theme.css"]; }',
      'digraph { A [label=<IMG SRC="https://example.com/a.png"/>]; }',
      'digraph { A [label="data:text/html,payload"]; }',
      'digraph { A [label=<A HREF="https://example.com">x</A>]; }',
      "digraph { A [label=\"u\\72l(https://example.com/payload)\"]; }",
    ];
    let loads = 0;

    for (const source of unsafeSources) {
      expect(guardGraphvizSource(source)).toMatchObject({ ok: false, reason: "unsafe" });
      expect(await renderGraphvizSource(source, "light", {
        loadRuntime: async () => {
          loads += 1;
          throw new Error("must not load");
        },
      })).toEqual({ status: "source", reason: "unsafe" });
    }
    expect(loads).toBe(0);
  });

  test("keeps source for malformed, unavailable, and timed-out renders", async () => {
    const malformedRuntime: GraphvizRuntime = {
      render: () => ({ status: "failure", errors: [{ message: "syntax error" }] }),
    };
    await expect(renderGraphvizSource(GRAPHVIZ_SOURCE, "light", {
      loadRuntime: async () => malformedRuntime,
    })).resolves.toEqual({ status: "source", reason: "invalid" });

    await expect(renderGraphvizSource(GRAPHVIZ_SOURCE, "light", {
      loadRuntime: async () => { throw new Error("wasm unavailable"); },
    })).resolves.toEqual({ status: "source", reason: "unavailable" });

    await expect(renderGraphvizSource(GRAPHVIZ_SOURCE, "light", {
      loadRuntime: () => new Promise<GraphvizRuntime>(() => undefined),
      timeoutMs: 1,
    })).resolves.toEqual({ status: "source", reason: "timeout" });
  });

  test("maps the dark theme to readable default Graphviz colours", () => {
    expect(graphvizRenderOptions("light")).toEqual({
      format: "svg",
      graphAttributes: { bgcolor: "transparent" },
    });
    const dark = graphvizRenderOptions("dark");
    expect(dark.graphAttributes).toMatchObject({ bgcolor: "transparent", fontcolor: "#e5e7eb" });
    expect(dark.nodeAttributes).toMatchObject({ color: "#e5e7eb", fontcolor: "#e5e7eb" });
    expect(dark.edgeAttributes).toMatchObject({ color: "#e5e7eb", fontcolor: "#e5e7eb" });
  });
});
