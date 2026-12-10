import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { setLocale } from "../src/i18n";
import { TemplatesView } from "../src/react-app/domains/templates/templates-view";

beforeEach(() => setLocale("en"));
afterAll(() => setLocale("pt-BR"));

describe("TemplatesView", () => {
  test("renders the empty Library state and read-only notice", () => {
    const html = renderToStaticMarkup(
      <TemplatesView
        workspaceId="ws_1"
        workspaceRoot="/tmp/workspace"
        scope="workspace"
        client={null}
        opencodeClient={null}
        baseUrl="http://127.0.0.1:8787"
        canWrite={false}
      />,
    );

    expect(html).toContain("Document templates");
    expect(html).toContain("No templates yet");
    expect(html).toContain("This workspace is read-only");
    expect(html).toContain("New document template");
    expect(html).toContain("Import template (.zip)");
  });
});
