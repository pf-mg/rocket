import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

const checklistPath = fileURLToPath(
  new URL("../src/react-app/domains/help/quick-start-checklist.tsx", import.meta.url),
);
const productTourPath = fileURLToPath(
  new URL("../src/react-app/domains/help/product-tour.tsx", import.meta.url),
);

describe("checklist completion contract", () => {
  test("auto-completes checklist items for connected providers including Ollama", () => {
    const source = readFileSync(checklistPath, "utf8");

    expect(source).toContain("checklistItemsForConnectedProviders(");
    expect(source).toContain("markChecklistItemsDone(completedIds)");
    expect(source).toContain('tourId: "browser"');
    expect(source).not.toContain("/help/trabalhar/arquivos-e-navegador");
  });

  test("marks the checklist item only when the tour is finished, not when dismissed", () => {
    const source = readFileSync(productTourPath, "utf8");

    expect(source).toContain("const finish = useCallback(() => {\n    markChecklistItemForTour(activeTour);\n    close();");
    expect(source).toContain("if (isLast) finish();");
  });

  test("the browser tour opens the built-in browser panel and highlights its toolbar", () => {
    const tourSource = readFileSync(productTourPath, "utf8");
    const sidePanelPath = fileURLToPath(
      new URL("../src/react-app/domains/session/panel/side-panel.tsx", import.meta.url),
    );
    const sidePanelSource = readFileSync(sidePanelPath, "utf8");

    expect(tourSource).toContain("browser: [");
    expect(tourSource).toContain("selector: '[data-tour=\"browser-toolbar\"]'");
    expect(tourSource).toContain("clickSelector: '[data-tour=\"browser\"]'");
    expect(sidePanelSource).toContain('data-tour="browser-toolbar"');
  });
});
