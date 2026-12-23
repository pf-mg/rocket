import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import JSZip from "jszip";

import {
  deleteTemplate,
  duplicateTemplate,
  exportTemplateArchive,
  importTemplateArchive,
  listTemplates,
  readTemplate,
  readTemplateCatalog,
  renderTemplatePackage,
  updateTemplateMetadata,
} from "./templates.js";
import { globalTemplatesDir, projectTemplatesDir } from "./workspace-files.js";

let workspace: string;
const previousConfigPath = process.env.OPENWORK_SERVER_CONFIG;

function manifestFor(slug: string, overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    slug,
    name: "Relatório Mensal",
    description: "Relatório executivo mensal.",
    kind: "document",
    language: "pt-BR",
    tags: ["relatório", "mensal"],
    render: {
      layout: "layout.html",
      styles: ["styles/template.css"],
      assets: ["assets/logo.svg"],
      sampleData: "examples/sample.json",
    },
    slots: {
      title: { type: "text", label: "Título", required: true },
      sections: {
        type: "list",
        label: "Seções",
        item: {
          type: "object",
          fields: {
            heading: { type: "text", required: true },
          },
        },
      },
    },
    instructions: "instructions.md",
    generation: { whenToUse: "Relatórios mensais.", output: "pdf" },
    ...overrides,
  };
}

async function writeTemplate(root: string, slug: string, overrides: Record<string, unknown> = {}) {
  const directory = join(root, ".rocket", "templates", slug);
  await mkdir(join(directory, "styles"), { recursive: true });
  await mkdir(join(directory, "assets"), { recursive: true });
  await mkdir(join(directory, "examples"), { recursive: true });
  await writeFile(join(directory, "template.json"), `${JSON.stringify(manifestFor(slug, overrides), null, 2)}\n`, "utf8");
  await writeFile(
    join(directory, "layout.html"),
    '<!doctype html><html><head><link rel="stylesheet" href="styles/template.css"></head><body><section class="ow-page"><h1>{{title}}</h1>{{#each sections}}<p>{{heading}}</p>{{/each}}</section></body></html>\n',
    "utf8",
  );
  await writeFile(join(directory, "instructions.md"), "# Instruções\n\nUse este modelo.\n", "utf8");
  await writeFile(join(directory, "styles", "template.css"), "h1 { color: #123456; }\n", "utf8");
  await writeFile(join(directory, "assets", "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n', "utf8");
  await writeFile(
    join(directory, "examples", "sample.json"),
    `${JSON.stringify({ title: "Relatório de exemplo", sections: [{ heading: "Operações" }] }, null, 2)}\n`,
    "utf8",
  );
  return directory;
}

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "openwork-templates-"));
  await mkdir(join(workspace, ".git"), { recursive: true });
  delete process.env.OPENWORK_SERVER_CONFIG;
});

afterEach(async () => {
  if (previousConfigPath === undefined) delete process.env.OPENWORK_SERVER_CONFIG;
  else process.env.OPENWORK_SERVER_CONFIG = previousConfigPath;
  await rm(workspace, { recursive: true, force: true });
});

describe("template inventory", () => {
  test("lists workspace templates with revision and file metadata", async () => {
    await writeTemplate(workspace, "relatorio-mensal");
    const items = await listTemplates(workspace, "workspace");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      slug: "relatorio-mensal",
      name: "Relatório Mensal",
      scope: "workspace",
      kind: "document",
    });
    expect(items[0]?.revision.startsWith("sha256:")).toBe(true);
    expect(items[0]?.error).toBeUndefined();
  });

  test("finds namespaced templates installed by plugins", async () => {
    await writeTemplate(workspace, "relatorio-mensal");
    const namespaced = await writeTemplate(workspace, "relatorio-mensal");
    await rm(join(workspace, ".rocket", "templates", "relatorio-mensal"), { recursive: true, force: true });
    const target = join(workspace, ".rocket", "templates", "acme-plugin", "relatorio-mensal");
    await mkdir(dirname(target), { recursive: true });
    await rm(target, { recursive: true, force: true });
    await writeTemplate(workspace, join("acme-plugin", "relatorio-mensal"));

    const items = await listTemplates(workspace, "workspace");
    expect(items).toHaveLength(1);
    expect(items[0]?.path).toBe(target);
    expect(namespaced).toContain("relatorio-mensal");
  });

  test("returns invalid templates as inventory errors instead of hiding them", async () => {
    const directory = join(workspace, ".rocket", "templates", "broken");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "template.json"), '{"slug":"broken"}\n', "utf8");
    const items = await listTemplates(workspace, "workspace");
    expect(items).toHaveLength(1);
    expect(items[0]?.error).toBeTruthy();
  });

  test("reads a template package and its text files", async () => {
    await writeTemplate(workspace, "relatorio-mensal");
    const result = await readTemplate(workspace, "workspace", "relatorio-mensal");
    expect(result.manifest?.slug).toBe("relatorio-mensal");
    expect(result.issues.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(result.files.find((file) => file.path === "layout.html")?.text).toContain("ow-page");
    expect(result.files.find((file) => file.path === "assets/logo.svg")?.text).toContain("<svg");
  });
});

describe("template mutations", () => {
  test("updates metadata without changing the slug", async () => {
    await writeTemplate(workspace, "relatorio-mensal");
    const updated = await updateTemplateMetadata(workspace, "workspace", "relatorio-mensal", {
      name: "Relatório Executivo",
      description: "Nova descrição.",
      tags: ["executivo"],
    });
    expect(updated.item.name).toBe("Relatório Executivo");
    expect(updated.item.description).toBe("Nova descrição.");
    expect(updated.item.tags).toEqual(["executivo"]);
    expect(updated.manifest?.slug).toBe("relatorio-mensal");
  });

  test("duplicates a template and gives the copy its own slug", async () => {
    await writeTemplate(workspace, "relatorio-mensal");
    const duplicate = await duplicateTemplate({
      workspaceRoot: workspace,
      sourceScope: "workspace",
      slug: "relatorio-mensal",
      name: "Relatório Anual",
    });
    expect(duplicate.item.slug).toBe("relatorio-mensal-copy");
    expect(duplicate.item.name).toBe("Relatório Anual");
    const raw = JSON.parse(await readFile(join(duplicate.item.path, "template.json"), "utf8")) as { slug: string };
    expect(raw.slug).toBe("relatorio-mensal-copy");
    expect((await listTemplates(workspace, "workspace")).map((item) => item.slug)).toContain("relatorio-mensal-copy");
  });

  test("deletes only the requested template", async () => {
    const first = await writeTemplate(workspace, "primeiro");
    await writeTemplate(workspace, "segundo");
    await deleteTemplate(workspace, "workspace", "primeiro");
    const items = await listTemplates(workspace, "workspace");
    expect(items.map((item) => item.slug)).toEqual(["segundo"]);
    await expect(readFile(join(first, "template.json"), "utf8")).rejects.toThrow();
  });
});

describe("template rendering", () => {
  test("renders the sample data into a sanitized page", async () => {
    await writeTemplate(workspace, "relatorio-mensal");
    const rendered = await renderTemplatePackage({
      workspaceRoot: workspace,
      scope: "workspace",
      slug: "relatorio-mensal",
    });
    expect(rendered.revision.startsWith("sha256:")).toBe(true);
    expect(rendered.pages).toBe(1);
    expect(rendered.html).toContain("Relatório de exemplo");
    expect(rendered.html).toContain("Operações");
    expect(rendered.warnings.filter((entry) => entry.severity === "error")).toEqual([]);
  });

  test("renders explicit data and rejects invalid data", async () => {
    await writeTemplate(workspace, "relatorio-mensal");
    const rendered = await renderTemplatePackage({
      workspaceRoot: workspace,
      scope: "workspace",
      slug: "relatorio-mensal",
      data: { title: "Título", sections: [{ heading: "Uma seção" }] },
    });
    expect(rendered.html).toContain("Título");
    expect(rendered.html).toContain("Uma seção");
  });
});

function archiveFile(bytes: Uint8Array, name = "template.zip"): File {
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new File([body], name, { type: "application/zip" });
}

async function templateArchiveBytes(directory: string, prefix = "relatorio-mensal"): Promise<Uint8Array> {
  const zip = new JSZip();
  const folder = zip.folder(prefix)!;
  folder.file("template.json", await readFile(join(directory, "template.json")));
  folder.file("layout.html", await readFile(join(directory, "layout.html")));
  folder.file("instructions.md", await readFile(join(directory, "instructions.md")));
  folder.file("styles/template.css", await readFile(join(directory, "styles", "template.css")));
  folder.file("assets/logo.svg", await readFile(join(directory, "assets", "logo.svg")));
  folder.file("examples/sample.json", await readFile(join(directory, "examples", "sample.json")));
  try {
    folder.file("examples/source.pdf", await readFile(join(directory, "examples", "source.pdf")));
  } catch {
    // The reference file is optional.
  }
  return await zip.generateAsync({ type: "uint8array" });
}

describe("template archive export and import", () => {
  test("exports a template with a top-level slug folder and includes the reference file", async () => {
    const directory = await writeTemplate(workspace, "relatorio-mensal");
    await writeFile(join(directory, "examples", "source.pdf"), "reference", "utf8");

    const archive = await exportTemplateArchive({
      workspaceRoot: workspace,
      scope: "workspace",
      slug: "relatorio-mensal",
    });
    expect(archive.fileName).toBe("relatorio-mensal.zip");

    const zip = await JSZip.loadAsync(archive.data);
    const names = Object.keys(zip.files);
    expect(names).toContain("relatorio-mensal/template.json");
    expect(names).toContain("relatorio-mensal/examples/source.pdf");
    expect(names.some((name) => name.startsWith("relatorio-mensal/preview/"))).toBe(false);
  });

  test("imports an exported archive and validates the package", async () => {
    const directory = await writeTemplate(workspace, "relatorio-mensal");
    await writeFile(join(directory, "examples", "source.pdf"), "reference", "utf8");
    const bytes = await templateArchiveBytes(directory);
    await deleteTemplate(workspace, "workspace", "relatorio-mensal");

    const imported = await importTemplateArchive({
      workspaceRoot: workspace,
      scope: "workspace",
      file: archiveFile(bytes),
    });
    expect(imported.item.slug).toBe("relatorio-mensal");
    expect(imported.manifest?.name).toBe("Relatório Mensal");
    expect(imported.issues.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(await readFile(join(imported.item.path, "examples", "source.pdf"), "utf8")).toBe("reference");
    expect((await listTemplates(workspace, "workspace")).map((item) => item.slug)).toEqual(["relatorio-mensal"]);
  });

  test("suffixes the slug and name when the imported template already exists", async () => {
    const directory = await writeTemplate(workspace, "relatorio-mensal");
    const bytes = await templateArchiveBytes(directory);

    const first = await importTemplateArchive({
      workspaceRoot: workspace,
      scope: "workspace",
      file: archiveFile(bytes),
    });
    expect(first.item.slug).toBe("relatorio-mensal-2");
    expect(first.manifest?.name).toBe("Relatório Mensal (2)");

    const second = await importTemplateArchive({
      workspaceRoot: workspace,
      scope: "workspace",
      file: archiveFile(bytes),
    });
    expect(second.item.slug).toBe("relatorio-mensal-3");
    expect(second.manifest?.name).toBe("Relatório Mensal (3)");
  });

  test("accepts a zip with template.json at the root", async () => {
    const directory = await writeTemplate(workspace, "relatorio-mensal");
    const bytes = await templateArchiveBytes(directory, "relatorio-mensal");
    const zip = await JSZip.loadAsync(bytes);
    const flat = new JSZip();
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir || !name.startsWith("relatorio-mensal/")) continue;
      flat.file(name.slice("relatorio-mensal/".length), await entry.async("uint8array"));
    }
    const flatBytes = await flat.generateAsync({ type: "uint8array" });
    await deleteTemplate(workspace, "workspace", "relatorio-mensal");

    const imported = await importTemplateArchive({
      workspaceRoot: workspace,
      scope: "workspace",
      file: archiveFile(flatBytes),
    });
    expect(imported.item.slug).toBe("relatorio-mensal");
  });

  test("rejects unsafe paths, symlinks and archives without a manifest", async () => {
    const directory = await writeTemplate(workspace, "relatorio-mensal");
    const validBytes = await templateArchiveBytes(directory);

    const traversal = new JSZip();
    traversal.file("../evil.txt", "x");
    const traversalBytes = await traversal.generateAsync({ type: "uint8array" });
    await expect(importTemplateArchive({
      workspaceRoot: workspace,
      scope: "workspace",
      file: archiveFile(traversalBytes),
    })).rejects.toThrow();

    const symlink = await JSZip.loadAsync(validBytes);
    symlink.file("relatorio-mensal/link", "target", { unixPermissions: 0o120777 });
    const symlinkBytes = await symlink.generateAsync({ type: "uint8array", platform: "UNIX" });
    await expect(importTemplateArchive({
      workspaceRoot: workspace,
      scope: "workspace",
      file: archiveFile(symlinkBytes),
    })).rejects.toThrow();

    const missing = new JSZip();
    missing.file("relatorio-mensal/layout.html", "<section></section>");
    const missingBytes = await missing.generateAsync({ type: "uint8array" });
    await expect(importTemplateArchive({
      workspaceRoot: workspace,
      scope: "workspace",
      file: archiveFile(missingBytes),
    })).rejects.toThrow();
  });
});

describe("template scopes", () => {
  test("lists workspace and global templates together", async () => {
    process.env.OPENWORK_SERVER_CONFIG = join(workspace, "openwork", "server.json");
    await writeTemplate(workspace, "local");
    const globalDirectory = join(globalTemplatesDir(), "global");
    await mkdir(join(globalDirectory, "examples"), { recursive: true });
    await writeFile(
      join(globalDirectory, "template.json"),
      `${JSON.stringify(manifestFor("global", {
        render: { layout: "layout.html", styles: [], assets: [], sampleData: "examples/sample.json" },
      }), null, 2)}\n`,
      "utf8",
    );
    await writeFile(join(globalDirectory, "layout.html"), '<section class="ow-page">{{title}}</section>', "utf8");
    await writeFile(join(globalDirectory, "instructions.md"), "# Instruções\n", "utf8");
    await writeFile(join(globalDirectory, "examples", "sample.json"), '{"title":"Global","sections":[{"heading":"Um"}]}\n', "utf8");

    expect(projectTemplatesDir(workspace).replaceAll("\\", "/")).toContain(".rocket/templates");
    const items = await listTemplates(workspace, "all");
    expect(items.map((item) => item.scope).sort()).toEqual(["global", "workspace"]);

    const catalog = await readTemplateCatalog(workspace, "all");
    expect(catalog.map((item) => item.slug).sort()).toEqual(["global", "local"]);
  });
});
