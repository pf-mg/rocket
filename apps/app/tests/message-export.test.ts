import { describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { UIMessage } from "ai";

import {
  buildMessageExportBody,
  exportTitleForMessages,
  messageMarkdown,
} from "../src/components/chat/message-export";

function assistant(id: string, parts: UIMessage["parts"]): UIMessage {
  return { id, role: "assistant", parts };
}

describe("message export", () => {
  test("collects assistant prose only and preserves Markdown source", () => {
    const messages = [
      assistant("a1", [
        { type: "text", text: "## Resultado" },
        { type: "reasoning", text: "internal reasoning" },
        { type: "text", text: "```mermaid\ngraph TD\nA --> B\n```" },
      ]),
      { id: "u1", role: "user", parts: [{ type: "text", text: "Pergunta" }] } as UIMessage,
    ];

    expect(messageMarkdown(messages)).toBe(
      "## Resultado\n\n```mermaid\ngraph TD\nA --> B\n```",
    );
  });

  test("derives a readable title from the first heading", () => {
    expect(exportTitleForMessages([
      assistant("a1", [{ type: "text", text: "# Análise trimestral\n\nConteúdo" }]),
    ])).toBe("Análise trimestral");
  });

  test("falls back to the localized title when there is no prose", () => {
    expect(exportTitleForMessages([])).not.toBe("");
  });

  test("includes assistant file images in the exported body", async () => {
    GlobalRegistrator.register({ url: "http://localhost/" });
    try {
      const container = document.createElement("div");
      container.innerHTML = `
        <div class="markdown-content"><p>Resumo</p></div>
        <div data-openwork-export-media="">
          <button type="button">
            <img src="data:image/png;base64,AAAA" alt="03-fallback.png" loading="lazy" style="max-height:160px;max-width:280px">
          </button>
        </div>
      `;

      const { body } = await buildMessageExportBody({
        messages: [assistant("a1", [{ type: "text", text: "Resumo" }])],
        container,
      });

      expect(body).toContain('alt="03-fallback.png"');
      expect(body).toContain("max-height: none");
      expect(body).not.toContain("<button");
    } finally {
      await GlobalRegistrator.unregister();
    }
  });

  test("keeps the rendered GraphViz SVG in the static export", async () => {
    GlobalRegistrator.register({ url: "http://localhost/" });
    try {
      const container = document.createElement("div");
      container.innerHTML = `
        <div class="markdown-content">
          <div data-openwork-diagram="graphviz" data-openwork-diagram-state="rendered">
            <div><span>GraphViz diagram</span><div data-openwork-diagram-export=""></div></div>
            <div data-openwork-diagram-rendered=""><svg xmlns="http://www.w3.org/2000/svg"><text>evidence</text></svg></div>
            <p data-openwork-diagram-status="">Rendered</p>
          </div>
        </div>
      `;

      const { body } = await buildMessageExportBody({
        messages: [assistant("a1", [{ type: "text", text: "Grafo" }])],
        container,
      });

      expect(body).toContain("<svg");
      expect(body).toContain("evidence");
      expect(body).not.toContain("data-openwork-diagram-export");
      expect(body).not.toContain("data-openwork-diagram-status");
      expect(body).not.toContain("data-openwork-diagram-source");
    } finally {
      await GlobalRegistrator.unregister();
    }
  });
});
