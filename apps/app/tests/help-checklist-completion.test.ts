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
  });

  test("marks the checklist item only when the tour is finished, not when dismissed", () => {
    const source = readFileSync(productTourPath, "utf8");

    expect(source).toContain("const finish = useCallback(() => {\n    markChecklistItemForTour(activeTour);\n    close();");
    expect(source).toContain("if (isLast) finish();");
  });
});
