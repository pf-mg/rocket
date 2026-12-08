import { describe, expect, test } from "bun:test";

import type { ComposerDraft } from "../src/app/types";
import { setLocale } from "../src/i18n";
import { encodeDocumentTemplateToken } from "../src/react-app/domains/session/surface/composer/document-template-token";
import { draftToParts } from "../src/react-app/domains/session/sync/draft-parts";

setLocale("en");

const token = encodeDocumentTemplateToken({
  slug: "monthly-report",
  name: "Monthly report",
  kind: "document",
  path: "/tmp/templates/monthly-report",
});

function draft(text: string): ComposerDraft {
  return {
    mode: "prompt",
    parts: [{ type: "text", text }],
    attachments: [],
    text,
    resolvedText: text,
  };
}

function textOf(parts: Awaited<ReturnType<typeof draftToParts>>) {
  return parts.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
}

describe("document template composer token", () => {
  test("expands at send time instead of storing the full instruction in the draft", async () => {
    const parts = await draftToParts(draft(`Use ${token}`), "/workspace", "ses_test", null);
    const text = textOf(parts);
    expect(text).toContain("Use the document template Monthly report");
    expect(text).toContain("/tmp/templates/monthly-report");
    expect(text).not.toContain("[document-template");
  });

  test("inlines the template package instead of exposing a filesystem path", async () => {
    const endpoint = {
      workspaceId: "ws_test",
      client: {
        uploadInbox: async () => {
          throw new Error("not used");
        },
        getTemplate: async () => ({
          files: [
            { path: "template.json", text: "{\"schemaVersion\":1}" },
            { path: "layout.html", text: "<main>{{title}}</main>" },
            { path: "logo.png", text: null },
          ],
        }),
      },
    } as unknown as Parameters<typeof draftToParts>[3];

    const parts = await draftToParts(draft(`Use ${token}`), "/workspace", "ses_test", endpoint);
    const text = textOf(parts);
    expect(text).toContain("Use the document template Monthly report");
    expect(text).toContain("OpenWork document template: Monthly report (monthly-report, document)");
    expect(text).toContain("### File: layout.html");
    expect(text).toContain("<main>{{title}}</main>");
    expect(text).not.toContain("/tmp/templates/monthly-report");
    expect(parts.some((part) => part.type === "text" && part.synthetic === true)).toBe(true);
  });

  test("expands even when other inline tokens are present", async () => {
    const parts = await draftToParts(
      draft(`See [attachment att_1] and use ${token}`),
      "/workspace",
      "ses_test",
      null,
    );
    const text = textOf(parts);
    expect(text).toContain("Use the document template Monthly report");
    expect(text).not.toContain("[document-template");
  });
});
