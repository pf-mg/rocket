import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeXlsxWorkbook } from "@openwork/workbook";

import {
  summarizeArtifactValidations,
  validateArtifact,
} from "./artifact-validation.js";

const roots: string[] = [];

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "rocket-artifact-validation-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

function pdf(text: string, withEof = true): Buffer {
  const body = [
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj",
    `% ${text}`,
    "trailer << /Root 1 0 R >>",
    "startxref",
    "0",
    "%%EOF",
    "x".repeat(600),
    ...(withEof ? [] : [""]),
  ].join("\n");
  return Buffer.from(withEof ? body : body.replace("%%EOF", ""), "latin1");
}

describe("artifact validation", () => {
  test("validates a PDF with header, EOF and expected text", async () => {
    const root = await workspace();
    const path = join(root, "relatorio-2026-01.pdf");
    await writeFile(path, pdf("Janeiro de 2026"));
    const result = await validateArtifact(path, {
      type: "pdf",
      requiredText: ["Janeiro de 2026"],
    }, {
      readPdfText: async () => "Relatório de Janeiro de 2026",
    });
    expect(result.status).toBe("validated");
    expect(result.type).toBe("pdf");
    expect(result.issues).toEqual([]);
  });

  test("fails a truncated PDF", async () => {
    const root = await workspace();
    const path = join(root, "truncado.pdf");
    await writeFile(path, pdf("", false));
    const result = await validateArtifact(path, { type: "pdf" }, {
      readPdfText: async () => "conteúdo",
    });
    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("pdf_eof_missing");
  });

  test("fails when required text is absent", async () => {
    const root = await workspace();
    const path = join(root, "relatorio.pdf");
    await writeFile(path, pdf("Fevereiro"));
    const result = await validateArtifact(path, {
      type: "pdf",
      requiredText: ["Março de 2026"],
    }, {
      readPdfText: async () => "Relatório de Fevereiro de 2026",
    });
    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("required_text_missing");
  });

  test("validates CSV headers, rows and expected text", async () => {
    const root = await workspace();
    const path = join(root, "resumo.csv");
    await writeFile(path, "Periodo;Total\n2026-01;10\n2026-02;20\n", "utf8");
    const result = await validateArtifact(path, {
      type: "csv",
      requiredHeaders: ["Periodo", "Total"],
      requiredText: ["2026-02"],
    });
    expect(result.status).toBe("validated");
  });

  test("fails a CSV with a missing header", async () => {
    const root = await workspace();
    const path = join(root, "resumo.csv");
    await writeFile(path, "Periodo;Total\n2026-01;10\n", "utf8");
    const result = await validateArtifact(path, {
      type: "csv",
      requiredHeaders: ["Unidade"],
    });
    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("csv_header_missing");
  });

  test("validates an XLSX workbook with a required sheet and headers", async () => {
    const root = await workspace();
    const path = join(root, "relatorio.xlsx");
    const workbook = await writeXlsxWorkbook([{
      name: "Resumo",
      rows: [
        ["Data", "Valor"],
        ["2026-01-01", 10],
      ],
      header: false,
    }]);
    await writeFile(path, workbook.bytes);
    const result = await validateArtifact(path, {
      type: "xlsx",
      requiredSheets: ["Resumo"],
      requiredHeaders: ["Data", "Valor"],
      requiredText: ["2026-01-01"],
    });
    expect(result.status).toBe("validated");
  });

  test("validates HTML and JSON artifacts", async () => {
    const root = await workspace();
    const htmlPath = join(root, "relatorio.html");
    await writeFile(htmlPath, "<!doctype html><html><body><h1>Janeiro</h1></body></html>", "utf8");
    expect((await validateArtifact(htmlPath, { type: "html", requiredText: ["Janeiro"] })).status).toBe("validated");

    const jsonPath = join(root, "dados.json");
    await writeFile(jsonPath, JSON.stringify({ periodo: "2026-01", total: 10 }), "utf8");
    expect((await validateArtifact(jsonPath, { type: "json", requiredText: ["2026-01"] })).status).toBe("validated");
  });

  test("fails a missing file", async () => {
    const root = await workspace();
    const result = await validateArtifact(join(root, "nao-existe.pdf"), { type: "pdf" });
    expect(result.exists).toBe(false);
    expect(result.status).toBe("failed");
    expect(result.issues[0]?.code).toBe("artifact_missing");
  });

  test("summary fails when no artifacts were produced", () => {
    const summary = summarizeArtifactValidations([]);
    expect(summary.status).toBe("failed");
    expect(summary.issues[0]?.code).toBe("no_artifacts");
  });
});
