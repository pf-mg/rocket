import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  applyTemplateDraft,
  createTemplateDraft,
  deleteTemplateDraft,
  previewTemplateDraft,
  readTemplateDraft,
  readTemplateDraftExampleBrief,
  snapshotTemplateDraft,
  undoTemplateDraft,
  updateTemplateDraftMetadata,
  uploadTemplateDraftFile,
  writeTemplateDraftFiles,
} from "./template-drafts.js";
import { listTemplates, readTemplate, updateTemplateMetadata } from "./templates.js";

let workspace: string;

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "openwork-template-drafts-"));
  await mkdir(join(workspace, ".git"), { recursive: true });
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe("template drafts", () => {
  test("creates a scaffold, validates and previews it", async () => {
    const draft = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      name: "Relatório de teste",
      description: "Um modelo de teste.",
    });
    expect(draft.draft.scope).toBe("workspace");
    expect(draft.manifest?.slug).toBe("relatorio-de-teste");
    expect(draft.issues.filter((issue) => issue.severity === "error")).toEqual([]);
    expect(draft.files.map((file) => file.path)).toContain("template.json");
    expect(draft.files.map((file) => file.path)).toContain("examples/sample.json");

    const preview = await previewTemplateDraft({
      scope: "workspace",
      workspaceRoot: workspace,
      id: draft.draft.id,
    });
    expect(preview.pages).toBeGreaterThan(0);
    expect(preview.html).toContain("ow-page");
    expect(preview.warnings.filter((issue) => issue.severity === "error")).toEqual([]);

    const highlighted = await previewTemplateDraft({
      scope: "workspace",
      workspaceRoot: workspace,
      id: draft.draft.id,
      highlightSlots: true,
    });
    expect(highlighted.html).toContain("data-ow-slot");
    expect(highlighted.html).toContain("ow-field");
  });

  test("reports a not-ready preview while the manifest is still invalid", async () => {
    const draft = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      name: "Modelo em edição",
    });
    await writeTemplateDraftFiles({
      workspaceRoot: workspace,
      scope: "workspace",
      id: draft.draft.id,
      changes: [{ path: "template.json", text: "{}" }],
    });

    await expect(previewTemplateDraft({
      scope: "workspace",
      workspaceRoot: workspace,
      id: draft.draft.id,
    })).rejects.toMatchObject({
      status: 409,
      code: "template_draft_not_ready",
    });
  });

  test("writes files, snapshots and undoes the last edit", async () => {
    const draft = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      name: "Modelo mutável",
    });
    await snapshotTemplateDraft("workspace", workspace, draft.draft.id);
    await writeTemplateDraftFiles({
      workspaceRoot: workspace,
      scope: "workspace",
      id: draft.draft.id,
      changes: [{ path: "styles/template.css", text: "h1 { color: #ff0000; }\n" }],
    });
    const changed = await readTemplateDraft("workspace", workspace, draft.draft.id);
    expect(changed.files.find((file) => file.path === "styles/template.css")?.text).toContain("#ff0000");

    const restored = await undoTemplateDraft("workspace", workspace, draft.draft.id);
    expect(restored.files.find((file) => file.path === "styles/template.css")?.text).not.toContain("#ff0000");
    expect(restored.snapshots).toBe(0);
  });

  test("uploads a text example and extracts a reference brief", async () => {
    const draft = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      name: "Modelo com exemplo",
    });
    const file = new File(["# Referência\n\nUse uma capa azul."], "referencia.md", { type: "text/markdown" });
    const uploaded = await uploadTemplateDraftFile({
      workspaceRoot: workspace,
      scope: "workspace",
      id: draft.draft.id,
      kind: "example",
      file,
    });
    expect(uploaded.path).toBe("examples/source.md");
    const brief = await readTemplateDraftExampleBrief("workspace", workspace, draft.draft.id);
    expect(brief?.kind).toBe("text");
    expect(brief?.text).toContain("capa azul");
  });

  test("applies a draft atomically and removes the draft", async () => {
    const draft = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      name: "Modelo publicável",
      description: "Descrição inicial.",
    });
    await writeTemplateDraftFiles({
      workspaceRoot: workspace,
      scope: "workspace",
      id: draft.draft.id,
      changes: [{ path: "examples/sample.json", text: '{"title":"Publicado","sections":[{"heading":"Um"}]}\n' }],
    });
    const applied = await applyTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      id: draft.draft.id,
      description: "Descrição publicada.",
    });
    expect(applied.item.slug).toBe("modelo-publicavel");
    expect(applied.manifest?.description).toBe("Descrição publicada.");
    expect((await listTemplates(workspace, "workspace")).map((item) => item.slug)).toEqual(["modelo-publicavel"]);
    await expect(readTemplateDraft("workspace", workspace, draft.draft.id)).rejects.toThrow("not found");
  });

  test("rejects apply when the published base changed", async () => {
    const first = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      name: "Modelo base",
    });
    const applied = await applyTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      id: first.draft.id,
    });
    const draft = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      baseSlug: applied.item.slug,
    });
    await updateTemplateMetadata(workspace, "workspace", applied.item.slug, { name: "Modelo base editado" });
    await expect(applyTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      id: draft.draft.id,
    })).rejects.toMatchObject({ status: 409, code: "template_draft_conflict" });
    expect((await readTemplate(workspace, "workspace", applied.item.slug)).item.name).toBe("Modelo base editado");
  });

  test("deletes a draft without touching published templates", async () => {
    const draft = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      name: "Modelo descartável",
    });
    await deleteTemplateDraft("workspace", workspace, draft.draft.id);
    await expect(readTemplateDraft("workspace", workspace, draft.draft.id)).rejects.toThrow("not found");
  });

  test("updates draft metadata", async () => {
    const draft = await createTemplateDraft({
      workspaceRoot: workspace,
      scope: "workspace",
      name: "Modelo de metadados",
    });
    const next = await updateTemplateDraftMetadata("workspace", workspace, draft.draft.id, {
      title: "Novo título",
      model: { providerID: "openai", modelID: "gpt-test" },
    });
    expect(next.title).toBe("Novo título");
    expect(next.model).toEqual({ providerID: "openai", modelID: "gpt-test" });
    const raw = JSON.parse(await readFile(join(draft.item.path, ".draft.json"), "utf8")) as { title: string };
    expect(raw.title).toBe("Novo título");
  });
});
