import { describe, expect, test } from "bun:test";

import { OpenWorkTemplateStudio } from "./openwork-template-studio.js";

async function plugin() {
  const hooks = await OpenWorkTemplateStudio();
  await hooks["experimental.chat.system.transform"]?.(
    { sessionID: "ses_studio" },
    { system: ["You are the Rocket document-template designer."] },
  );
  return hooks;
}

describe("template studio tool fence", () => {
  test("allows read/write/edit inside a draft", async () => {
    const hooks = await plugin();
    const before = hooks["tool.execute.before"];
    if (!before) throw new Error("missing hook");
    await expect(before(
      { tool: "write", sessionID: "ses_studio", callID: "call_1" },
      { args: { filePath: "/workspace/.opencode/openwork/template-drafts/tpl_1/styles/template.css", content: "x" } },
    )).resolves.toBeUndefined();
    await expect(before(
      { tool: "read", sessionID: "ses_studio", callID: "call_2" },
      { args: { path: "~/.config/openwork/template-drafts/tpl_1/template.json" } },
    )).resolves.toBeUndefined();
    await expect(before(
      { tool: "openwork_pdf_pages", sessionID: "ses_studio", callID: "call_pdf" },
      { args: { pdf_path: "/workspace/.opencode/openwork/template-drafts/tpl_1/examples/source.pdf", pages: [1] } },
    )).resolves.toBeUndefined();
  });

  test("rejects writes outside the draft", async () => {
    const hooks = await plugin();
    const before = hooks["tool.execute.before"];
    if (!before) throw new Error("missing hook");
    await expect(before(
      { tool: "write", sessionID: "ses_studio", callID: "call_3" },
      { args: { filePath: "/workspace/README.md", content: "x" } },
    )).rejects.toThrow("template-drafts");
    await expect(before(
      { tool: "read", sessionID: "ses_studio", callID: "call_4" },
      { args: { path: "/workspace/.opencode/openwork/template-drafts/../secret.txt" } },
    )).rejects.toThrow("template-drafts");
  });

  test("keeps tools scoped to the active draft directory", async () => {
    const hooks = await OpenWorkTemplateStudio();
    await hooks["experimental.chat.system.transform"]?.(
      { sessionID: "ses_scoped" },
      { system: ["You are the Rocket document-template designer."] },
    );
    await hooks["experimental.chat.messages.transform"]?.(
      {},
      {
        messages: [{
          info: { sessionID: "ses_scoped", role: "user" },
          parts: [{
            type: "text",
            text: "Diretório do rascunho: /data/openwork-dev-data/template-drafts/tpl_abc\nArquivos:\n- template.json",
          }],
        }],
      },
    );
    const before = hooks["tool.execute.before"];
    if (!before) throw new Error("missing hook");
    const draft = "/data/openwork-dev-data/template-drafts/tpl_abc";
    await expect(before(
      { tool: "write", sessionID: "ses_scoped", callID: "call_inside" },
      { args: { filePath: `${draft}/assets/new.svg`, content: "x" } },
    )).resolves.toBeUndefined();
    await expect(before(
      { tool: "read", sessionID: "ses_scoped", callID: "call_relative" },
      { args: { path: "template.json" } },
    )).resolves.toBeUndefined();
    await expect(before(
      { tool: "write", sessionID: "ses_scoped", callID: "call_other_root" },
      { args: { filePath: "/data/openwork-data/template-drafts/tpl_abc/assets/new.svg", content: "x" } },
    )).rejects.toThrow("active draft");
    await expect(before(
      { tool: "read", sessionID: "ses_scoped", callID: "call_traversal" },
      { args: { path: `${draft}/../other/secret.txt` } },
    )).rejects.toThrow("active draft");
  });

  test("rejects direct PDF reads so the page tool is used", async () => {
    const hooks = await plugin();
    const before = hooks["tool.execute.before"];
    if (!before) throw new Error("missing hook");
    await expect(before(
      { tool: "read", sessionID: "ses_studio", callID: "call_pdf_read" },
      { args: { filePath: "/workspace/.opencode/openwork/template-drafts/tpl_1/examples/source.pdf" } },
    )).rejects.toThrow("openwork_pdf_pages");
  });

  test("leaves normal sessions untouched", async () => {
    const hooks = await OpenWorkTemplateStudio();
    const before = hooks["tool.execute.before"];
    if (!before) throw new Error("missing hook");
    await expect(before(
      { tool: "bash", sessionID: "ses_normal", callID: "call_normal" },
      { args: { command: "ls" } },
    )).resolves.toBeUndefined();
  });

  test("rejects shell, network, subagents and unknown tools", async () => {
    const hooks = await plugin();
    const before = hooks["tool.execute.before"];
    if (!before) throw new Error("missing hook");
    for (const tool of ["bash", "webfetch", "task", "mcp_fetch", "openwork_execute", "apply_patch"]) {
      await expect(before(
        { tool, sessionID: "ses_studio", callID: `call_${tool}` },
        { args: {} },
      )).rejects.toThrow("disabled");
    }
  });
});
