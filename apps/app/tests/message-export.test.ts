import { describe, expect, test } from "bun:test";
import type { UIMessage } from "ai";

import {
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
});
