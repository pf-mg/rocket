import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startServer } from "./server.js";
import type { ServerConfig } from "./types.js";

type Served = { port: number; stop: (closeActiveConnections?: boolean) => void | Promise<void> };

const stops: Array<() => void | Promise<void>> = [];
const roots: string[] = [];

afterEach(async () => {
  while (stops.length) await stops.pop()?.();
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

function manifest(slug: string) {
  return {
    schemaVersion: 1,
    slug,
    name: "Relatório Mensal",
    description: "Relatório executivo mensal.",
    kind: "document",
    language: "pt-BR",
    tags: ["relatório"],
    render: {
      layout: "layout.html",
      styles: ["styles/template.css"],
      assets: [],
      sampleData: "examples/sample.json",
    },
    slots: {
      title: { type: "text", required: true },
      sections: {
        type: "list",
        item: {
          type: "object",
          fields: { heading: { type: "text", required: true } },
        },
      },
    },
    instructions: "instructions.md",
    generation: { whenToUse: "Relatórios mensais.", output: "pdf" },
  };
}

async function writeTemplate(workspaceRoot: string, slug = "relatorio-mensal") {
  const directory = join(workspaceRoot, ".opencode", "templates", slug);
  await mkdir(join(directory, "styles"), { recursive: true });
  await mkdir(join(directory, "examples"), { recursive: true });
  await writeFile(join(directory, "template.json"), `${JSON.stringify(manifest(slug), null, 2)}\n`, "utf8");
  await writeFile(
    join(directory, "layout.html"),
    '<!doctype html><html><head><link rel="stylesheet" href="styles/template.css"></head><body><section class="ow-page"><h1>{{title}}</h1>{{#each sections}}<p>{{heading}}</p>{{/each}}</section></body></html>\n',
    "utf8",
  );
  await writeFile(join(directory, "instructions.md"), "# Instruções\n", "utf8");
  await writeFile(join(directory, "styles", "template.css"), "h1 { color: #123456; }\n", "utf8");
  await writeFile(join(directory, "examples", "sample.json"), '{"title":"Relatório de exemplo","sections":[{"heading":"Operações"}]}\n', "utf8");
}

async function startOpenworkServer(workspaceRoot: string, readOnly = false) {
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 0,
    token: "owt_test_token",
    hostToken: "owt_host_token",
    approval: { mode: "auto", timeoutMs: 1000 },
    corsOrigins: ["*"],
    workspaces: [{ id: "ws_1", name: "Workspace", path: workspaceRoot, preset: "starter", workspaceType: "local" }],
    authorizedRoots: [workspaceRoot],
    readOnly,
    startedAt: Date.now(),
    tokenSource: "cli",
    hostTokenSource: "cli",
    logFormat: "pretty",
    logRequests: false,
  };
  const server = await startServer(config) as Served;
  stops.push(() => server.stop(true));
  return { base: `http://127.0.0.1:${server.port}`, token: config.token };
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Connection: "close" };
}

describe("template routes", () => {
  test("lists, reads, renders, updates, duplicates and deletes templates", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "openwork-templates-e2e-"));
    roots.push(workspace);
    await mkdir(join(workspace, ".git"), { recursive: true });
    await writeTemplate(workspace);
    const { base, token } = await startOpenworkServer(workspace);

    const capabilities = await fetch(`${base}/capabilities`, { headers: auth(token) });
    expect(capabilities.status).toBe(200);
    const capabilitiesBody = await capabilities.json() as { templates?: unknown };
    expect(capabilitiesBody.templates).toMatchObject({ read: true, write: true, studio: true });

    const list = await fetch(`${base}/workspace/ws_1/templates`, { headers: auth(token) });
    expect(list.status).toBe(200);
    const listed = await list.json() as { items: Array<{ slug: string; revision: string; error?: string }> };
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ slug: "relatorio-mensal" });
    expect(listed.items[0]?.revision.startsWith("sha256:")).toBe(true);
    expect(listed.items[0]?.error).toBeUndefined();

    const catalog = await fetch(`${base}/workspace/ws_1/templates/catalog`, { headers: auth(token) });
    expect(catalog.status).toBe(200);
    const catalogBody = await catalog.json() as { items: Array<{ slug: string; whenToUse: string }> };
    expect(catalogBody.items[0]).toMatchObject({ slug: "relatorio-mensal", whenToUse: "Relatórios mensais." });

    const detail = await fetch(`${base}/workspace/ws_1/templates/relatorio-mensal`, { headers: auth(token) });
    expect(detail.status).toBe(200);
    const detailBody = await detail.json() as { manifest: { slug: string }; files: Array<{ path: string; text?: string }>; issues: unknown[] };
    expect(detailBody.manifest.slug).toBe("relatorio-mensal");
    expect(detailBody.files.find((file) => file.path === "layout.html")?.text).toContain("ow-page");
    expect(detailBody.issues).toEqual([]);

    const render = await fetch(`${base}/workspace/ws_1/templates/relatorio-mensal/render`, {
      method: "POST",
      headers: auth(token),
      body: JSON.stringify({ data: { title: "Título", sections: [{ heading: "Operações" }] } }),
    });
    expect(render.status).toBe(200);
    const rendered = await render.json() as { html: string; pages: number };
    expect(rendered.pages).toBe(1);
    expect(rendered.html).toContain("Título");
    expect(rendered.html).toContain("Operações");

    const update = await fetch(`${base}/workspace/ws_1/templates/relatorio-mensal`, {
      method: "PATCH",
      headers: auth(token),
      body: JSON.stringify({ name: "Relatório Executivo", tags: ["executivo"] }),
    });
    expect(update.status).toBe(200);
    const updated = await update.json() as { item: { name: string; tags: string[] } };
    expect(updated.item).toMatchObject({ name: "Relatório Executivo", tags: ["executivo"] });

    const duplicate = await fetch(`${base}/workspace/ws_1/templates/relatorio-mensal/duplicate`, {
      method: "POST",
      headers: auth(token),
      body: JSON.stringify({ name: "Relatório Anual" }),
    });
    expect(duplicate.status).toBe(201);
    const duplicated = await duplicate.json() as { item: { slug: string } };
    expect(duplicated.item.slug).toBe("relatorio-mensal-copy");

    const remove = await fetch(`${base}/workspace/ws_1/templates/relatorio-mensal`, {
      method: "DELETE",
      headers: auth(token),
    });
    expect(remove.status).toBe(200);

    const after = await fetch(`${base}/workspace/ws_1/templates`, { headers: auth(token) });
    const afterBody = await after.json() as { items: Array<{ slug: string }> };
    expect(afterBody.items.map((item) => item.slug)).toEqual(["relatorio-mensal-copy"]);
  });

  test("exports and imports a template ZIP over HTTP", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "openwork-templates-archive-"));
    roots.push(workspace);
    await writeTemplate(workspace);
    const { base, token } = await startOpenworkServer(workspace);
    const authOnly = { Authorization: `Bearer ${token}`, Connection: "close" };

    const exported = await fetch(`${base}/workspace/ws_1/templates/relatorio-mensal/export`, {
      headers: auth(token),
    });
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toBe("application/zip");
    expect(exported.headers.get("content-disposition")).toContain("relatorio-mensal.zip");
    const bytes = new Uint8Array(await exported.arrayBuffer());
    expect(bytes.byteLength).toBeGreaterThan(0);

    const remove = await fetch(`${base}/workspace/ws_1/templates/relatorio-mensal`, {
      method: "DELETE",
      headers: auth(token),
    });
    expect(remove.status).toBe(200);

    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const form = new FormData();
    form.append("file", new File([body], "relatorio-mensal.zip", { type: "application/zip" }));
    form.append("scope", "workspace");
    const imported = await fetch(`${base}/workspace/ws_1/templates/import`, {
      method: "POST",
      headers: authOnly,
      body: form,
    });
    expect(imported.status).toBe(201);
    const importedBody = await imported.json() as { item: { slug: string } };
    expect(importedBody.item.slug).toBe("relatorio-mensal");

    const list = await fetch(`${base}/workspace/ws_1/templates`, { headers: auth(token) });
    const listed = await list.json() as { items: Array<{ slug: string }> };
    expect(listed.items.map((item) => item.slug)).toEqual(["relatorio-mensal"]);
  });

  test("rejects writes when the server is read-only", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "openwork-templates-readonly-"));
    roots.push(workspace);
    await writeTemplate(workspace);
    const { base, token } = await startOpenworkServer(workspace, true);

    const update = await fetch(`${base}/workspace/ws_1/templates/relatorio-mensal`, {
      method: "PATCH",
      headers: auth(token),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(update.status).toBe(403);
    const body = await update.json() as { code?: string };
    expect(body.code).toBe("read_only");
  });
});
