import { describe, expect, test } from "bun:test";
import type { QuestionInfo } from "@opencode-ai/sdk/v2/client";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { t } from "../src/i18n";
import {
  QuestionPanel,
  questionPreviewDocument,
  splitQuestionBody,
} from "../src/react-app/domains/session/modals/question-modal";

function renderQuestion(question: QuestionInfo) {
  return renderToStaticMarkup(
    React.createElement(QuestionPanel, {
      questions: [question],
      busy: false,
      onReply: () => {},
    }),
  );
}

describe("QuestionPanel", () => {
  test("shows custom answer input when custom is omitted", () => {
    const html = renderQuestion({
      header: "Choice",
      question: "Pick one",
      options: [{ label: "Yes", description: "Proceed" }],
    });

    expect(html).toContain(t("question_modal.custom_answer_label"));
    expect(html).toContain(t("question_modal.custom_answer_placeholder"));
  });

  test("hides custom answer input when custom is false", () => {
    const html = renderQuestion({
      header: "Choice",
      question: "Pick one",
      options: [{ label: "Yes", description: "Proceed" }],
      custom: false,
    });

    expect(html).not.toContain(t("question_modal.custom_answer_label"));
    expect(html).not.toContain(t("question_modal.custom_answer_placeholder"));
  });

  test("renders markdown in the question body", () => {
    const html = renderQuestion({
      header: "Review",
      question: "Send **this draft** to the team?",
      options: [{ label: "Send", description: "Deliver it" }],
    });

    expect(html).toContain("<strong>this draft</strong>");
    expect(html).not.toContain("**this draft**");
  });

  test("renders a fenced html artifact as a sandboxed preview", () => {
    const html = renderQuestion({
      header: "Review",
      question: "Check the email:\n\n```html\n<h1>Hello</h1>\n```",
      options: [{ label: "Send", description: "Deliver it" }],
    });

    expect(html).toContain(t("question_modal.artifact_preview"));
    expect(html).toContain("<iframe");
    expect(html).toContain('sandbox=""');
  });
});

describe("question body segmentation", () => {
  test("splits markdown and html fences in order", () => {
    expect(splitQuestionBody("Intro\n```html\n<p>Hi</p>\n```\nOutro")).toEqual([
      { kind: "markdown", text: "Intro\n" },
      { kind: "html", html: "<p>Hi</p>\n" },
      { kind: "markdown", text: "\nOutro" },
    ]);
  });

  test("keeps plain text as a single markdown segment", () => {
    expect(splitQuestionBody("Just text")).toEqual([{ kind: "markdown", text: "Just text" }]);
  });

  test("preview documents carry a strict content security policy", () => {
    const document = questionPreviewDocument("<p>Hi</p>");
    expect(document).toContain("Content-Security-Policy");
    expect(document).toContain("default-src 'none'");
  });
});
