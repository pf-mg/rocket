import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

const welcomePagePath = fileURLToPath(
  new URL("../src/react-app/domains/onboarding/welcome-page.tsx", import.meta.url),
);
const welcomeRoutePath = fileURLToPath(
  new URL("../src/react-app/shell/welcome-route.tsx", import.meta.url),
);
const productTourPath = fileURLToPath(
  new URL("../src/react-app/domains/help/product-tour.tsx", import.meta.url),
);

describe("welcome onboarding contract", () => {
  test("welcome page explains workspaces and offers tutorials before creating one", () => {
    const source = readFileSync(welcomePagePath, "utf8");

    expect(source).toContain('data-testid="welcome-workspace-intro"');
    expect(source).toContain('t("welcome.workspace_intro_title")');
    expect(source).toContain('t("welcome.workspace_intro_body")');
    expect(source).toContain('data-testid="welcome-browse-tutorials"');
    expect(source).toContain('t("welcome.browse_tutorials")');
    expect(source).toContain('"welcome.folder_read"');
    expect(source).toContain('"welcome.folder_write"');
    expect(source).toContain('"welcome.folder_anything"');
  });

  test("welcome route opens help and hands off to the essential tour after creating a workspace", () => {
    const source = readFileSync(welcomeRoutePath, "utf8");

    expect(source).toContain('onOpenHelp={() => navigate(helpArticleRoute("comecar/primeira-tarefa"))}');
    expect(source).toContain("markWorkspaceCreatedForOnboarding(targetWorkspaceId)");
    expect(source).toContain("markWorkspaceCreatedForOnboarding(createdId)");
  });

  test("product tour waits for the workspace before opening a workspace-scoped request", () => {
    const source = readFileSync(productTourPath, "utf8");

    expect(source).toContain("function workspaceIsReady(): boolean");
    expect(source).toContain("function workspaceIsReady()");
    expect(source).toContain("if (nextContext.workspaceId && !workspaceIsReady()) return false;");
    expect(source).toContain("if (nextContext.workspaceId && !workspaceIsReady()) return;");
  });
});
