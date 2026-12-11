import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AutonomyPanel } from "../src/react-app/domains/settings/panels/autonomy-panel";

describe("autonomy settings panel", () => {
  test("explains that the server is required when unavailable", () => {
    const html = renderToStaticMarkup(
      React.createElement(AutonomyPanel, {
        openworkServerClient: null,
        openworkServerStatus: "disconnected",
        runtimeWorkspaceId: null,
      }),
    );
    expect(html).toContain("Padrões da execução autônoma");
    expect(html).toContain("Conecte o servidor OpenWork");
  });

  test("marks the panel as an autonomy defaults surface", () => {
    const html = renderToStaticMarkup(
      React.createElement(AutonomyPanel, {
        openworkServerClient: null,
        openworkServerStatus: "disconnected",
        runtimeWorkspaceId: "ws_1",
      }),
    );
    expect(html).not.toContain("Iniciar execução autônoma");
  });
});
