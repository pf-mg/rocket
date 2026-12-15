import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { BrowserGuardsPanel } from "../src/react-app/domains/settings/panels/browser-guards-panel";

describe("browser guards settings panel", () => {
  test("explains the desktop requirement when the bridge is unavailable", () => {
    const html = renderToStaticMarkup(React.createElement(BrowserGuardsPanel));
    expect(html).toContain("Guardas do navegador");
    expect(html).toContain("aplicativo desktop");
  });
});
