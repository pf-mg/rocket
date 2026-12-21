import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { automationRuntimeKnowledge, OpenWorkCapabilitiesKnowledge } from "./openwork-capabilities-knowledge.js";

process.env.ROCKET_DOCS_DIR = resolve(import.meta.dir, "../../../../docs/usuario");

describe("Rocket capabilities knowledge plugin", () => {
  test("injects Rocket-specific guidance grounded in bundled docs", async () => {
    const plugin = await OpenWorkCapabilitiesKnowledge();
    const output = { system: [] };

    await plugin["experimental.chat.system.transform"]({}, output);

    const knowledge = output.system.join("\n");
    expect(knowledge).toContain("You are running inside Rocket.");
    expect(knowledge).toContain("rocket_docs_search and rocket_docs_read as the first source of truth");
    expect(knowledge).toContain("pt-BR/configurar/pleiades.md");
    expect(knowledge).not.toContain("openwork_docs_search");
    expect(knowledge).not.toContain("openwork_docs_read");
    expect(knowledge).not.toContain("OpenWork Cloud");
    expect(knowledge).not.toContain("OpenWork documentation tools");
    expect(knowledge).not.toContain("api.openworklabs.com");
    expect(knowledge).toContain("Configurar Pleiades");
    expect(knowledge).toContain("Library");
    expect(knowledge).toContain("Settings > Permissions");
    expect(knowledge).toContain("rocket_docs_read");
    expect(knowledge).toContain("offline help center");
    expect(knowledge).toContain("Autonomy never expands a blocked permission");
  });

  test("does not inject placeholder text such as None", async () => {
    const plugin = await OpenWorkCapabilitiesKnowledge();
    const output = { system: [] };
    await plugin["experimental.chat.system.transform"]({}, output);
    expect(output.system.join("\n")).not.toContain("None");
  });

  test("extends the engine system entry instead of adding a second system message", async () => {
    const plugin = await OpenWorkCapabilitiesKnowledge();
    const output = { system: ["engine header"] };

    await plugin["experimental.chat.system.transform"]({}, output);

    expect(output.system).toHaveLength(1);
    expect(output.system[0].startsWith("engine header\n\nYou are running inside Rocket.")).toBe(true);
  });

  test("searches and reads the bundled Rocket docs in both languages", async () => {
    const plugin = await OpenWorkCapabilitiesKnowledge();
    const ptSearch = await plugin.tool.rocket_docs_search.execute({ query: "configurar pleiades", limit: 5 });
    expect(ptSearch).toContain("pt-BR/configurar/pleiades.md");

    const read = await plugin.tool.rocket_docs_read.execute({
      path: "pt-BR/configurar/pleiades.md",
    });
    expect(read).toContain("Configurar o Pleiades");
    expect(read).toContain("Servidor Pleiades");

    const enSearch = await plugin.tool.rocket_docs_search.execute({ query: "document template", limit: 5 });
    expect(enSearch).toContain("en/recursos/modelos-de-documentos.md");
  });

  test("rejects path traversal and unknown documents", async () => {
    const plugin = await OpenWorkCapabilitiesKnowledge();
    await expect(plugin.tool.rocket_docs_read.execute({ path: "../secret.md" })).rejects.toThrow("Invalid docs path");
    await expect(plugin.tool.rocket_docs_read.execute({ path: "pt-BR/nao-existe.md" })).rejects.toThrow("Rocket docs page not found");
  });

  test("bundles plugin entrypoints at the top level for packaged Resources/opencode-plugins", async () => {
    const packageJson = JSON.parse(
      await readFile(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { scripts?: { build?: string } };
    expect(packageJson.scripts?.build).toContain("--root src/opencode-plugins");
  });

  test("describes Rocket desktop automations without OpenWork Cloud branches", () => {
    const knowledge = automationRuntimeKnowledge();
    expect(knowledge).toContain("Rocket has first-class Automations");
    expect(knowledge).toContain("signed-in desktop runner");
    expect(knowledge).toContain("there is no interval schedule");
    expect(knowledge).toContain("automation.propose");
    expect(knowledge).not.toContain("createCloudAutomation");
    expect(knowledge).not.toContain("Daytona");
  });
});
