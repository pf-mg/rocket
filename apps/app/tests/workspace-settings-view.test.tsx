import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { setLocale } from "../src/i18n";
import { parseSettingsPath } from "../src/react-app/shell/settings-route";
import { WorkspaceSettingsView } from "../src/react-app/domains/workspace/workspace-settings-view";

const appSidebarPath = fileURLToPath(
  new URL("../src/react-app/domains/session/sidebar/app-sidebar.tsx", import.meta.url),
);

describe("Workspace edit entry", () => {
  test("workspace actions menu opens workspace settings and renames the rename item", () => {
    const source = readFileSync(appSidebarPath, "utf8");
    expect(source).toContain("onOpenWorkspaceSettings(workspace.id)");
    expect(source).toContain('t("workspace_list.edit_workspace")');
    expect(source).toContain('t("workspace_list.edit_name")');
  });

  test("workspace settings route parses the workspace overview tab", () => {
    expect(parseSettingsPath("/workspace/workspace_1/settings/workspace")).toEqual({
      tab: "workspace",
      redirectPath: null,
    });
  });

  test("renders workspace details and the RAG section", () => {
    setLocale("pt-BR");
    const html = renderToStaticMarkup(
      <WorkspaceSettingsView
        workspace={{
          id: "workspace_1",
          name: "Processos",
          path: "/tmp/processos",
          workspaceType: "local",
        }}
        runtimeWorkspaceId="workspace_1"
        openworkServerClient={null}
        onRenameWorkspace={() => {}}
      />,
    );
    expect(html).toContain("Detalhes do workspace");
    expect(html).toContain("/tmp/processos");
    expect(html).toContain("Renomear workspace");
    expect(html).toContain("Base de conhecimento (RAG)");
  });
});
