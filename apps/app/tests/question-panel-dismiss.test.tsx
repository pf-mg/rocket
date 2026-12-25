/** @jsxImportSource react */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { QuestionInfo } from "@opencode-ai/sdk/v2/client";

import { Tool } from "../src/components/ui/tool";
import { currentLocale, setLocale } from "../src/i18n";
import { QuestionPanel } from "../src/react-app/domains/session/modals/question-modal";

const questions: QuestionInfo[] = [{
  header: "Formato",
  question: "PDF ou Word?",
  options: [{ label: "PDF", description: "Arquivo final" }],
}];

const initialLocale = currentLocale();
beforeEach(() => setLocale("pt-BR"));
afterEach(() => setLocale(initialLocale));

describe("question panel dismissal", () => {
  test("offers Dismiss next to the answers", () => {
    const html = renderToStaticMarkup(
      <QuestionPanel questions={questions} busy={false} onReply={() => {}} onDismiss={() => {}} />,
    );
    expect(html).toContain("Dispensar");
    expect(html).toContain("PDF");
  });

  test("hides Dismiss when nothing can decline the question", () => {
    const html = renderToStaticMarkup(<QuestionPanel questions={questions} busy={false} onReply={() => {}} />);
    expect(html).not.toContain("Dispensar");
  });

  test("shows a dismissed question as dismissed, and a real error as failed", () => {
    const render = (errorText: string) => renderToStaticMarkup(
      <Tool
        title="Formato"
        toolPart={{
          type: "dynamic-tool",
          toolName: "question",
          toolCallId: "call_1",
          state: "output-error",
          input: { questions },
          errorText,
        }}
      />,
    );
    expect(render("The user dismissed this question")).toContain("dispensada");
    expect(render("The user dismissed this question")).not.toContain("falhou");
    expect(render("Invalid arguments")).not.toContain("dispensada");
  });
});
