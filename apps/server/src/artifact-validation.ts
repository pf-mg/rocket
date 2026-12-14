/**
 * Deterministic artifact validation.
 *
 * The orchestrator never treats "the file exists" as success. Each artifact is
 * inspected according to its type and the expectation attached to the task.
 * A model-assisted review can be layered on top by the runner, but these checks
 * always run first and are the source of the final classification.
 */
import { open, lstat } from "node:fs/promises";
import { extname } from "node:path";
import JSZip from "jszip";

export type ArtifactValidationStatus = "validated" | "completed_with_warnings" | "failed";

export interface ArtifactIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
}

export interface ArtifactExpectation {
  /** Exact path expected. When omitted, the file is discovered by type. */
  path?: string;
  /** Directory expected to contain the artifact. */
  directory?: string;
  type?: string;
  minBytes?: number;
  /** Text that must appear in the document (extracted text when possible). */
  requiredText?: string[];
  /** Required CSV/XLSX headers (case-insensitive, order-independent). */
  requiredHeaders?: string[];
  /** Required XLSX/DOCX/PPTX sheet or part names. */
  requiredSheets?: string[];
}

export interface ArtifactValidation {
  path: string;
  type: string;
  exists: boolean;
  bytes: number;
  status: ArtifactValidationStatus;
  issues: ArtifactIssue[];
  /** Short, non-sensitive extraction used to prove requiredText was present. */
  textSample?: string;
}

export interface ArtifactValidationSummary {
  status: ArtifactValidationStatus;
  artifacts: ArtifactValidation[];
  issues: ArtifactIssue[];
}

export interface ArtifactValidationOptions {
  /** Override PDF text extraction (tests, or hosts without the PDF runtime). */
  readPdfText?: (bytes: Uint8Array) => Promise<string>;
  maxTextBytes?: number;
}

const DEFAULT_MIN_BYTES: Record<string, number> = {
  pdf: 512,
  xlsx: 512,
  docx: 512,
  pptx: 512,
  csv: 8,
  html: 16,
  json: 2,
  image: 64,
  text: 1,
  any: 1,
};

const MAX_READ_BYTES = 8 * 1024 * 1024;

function issue(severity: ArtifactIssue["severity"], code: string, message: string): ArtifactIssue {
  return { severity, code, message };
}

function statusOf(issues: ArtifactIssue[]): ArtifactValidationStatus {
  if (issues.some((entry) => entry.severity === "error")) return "failed";
  if (issues.some((entry) => entry.severity === "warning")) return "completed_with_warnings";
  return "validated";
}

export function artifactTypeForPath(path: string): string {
  const extension = extname(path).toLowerCase().replace(/^\./, "");
  if (extension === "pdf") return "pdf";
  if (extension === "xlsx" || extension === "xls" || extension === "ods") return "xlsx";
  if (extension === "docx" || extension === "doc" || extension === "odt") return "docx";
  if (extension === "pptx" || extension === "ppt" || extension === "odp") return "pptx";
  if (extension === "csv") return "csv";
  if (extension === "html" || extension === "htm") return "html";
  if (extension === "json") return "json";
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "tif", "tiff"].includes(extension)) return "image";
  if (["md", "markdown", "txt", "text", "log"].includes(extension)) return "text";
  return extension || "any";
}

async function readHead(path: string, length: number): Promise<Buffer> {
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function readAll(path: string): Promise<Buffer> {
  const handle = await open(path, "r");
  try {
    const stats = await handle.stat();
    const size = Math.min(stats.size, MAX_READ_BYTES);
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function readTail(path: string, length: number): Promise<Buffer> {
  const handle = await open(path, "r");
  try {
    const stats = await handle.stat();
    const start = Math.max(0, stats.size - length);
    const buffer = Buffer.alloc(Math.min(length, stats.size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function decodeText(bytes: Uint8Array): string {
  const text = Buffer.from(bytes).toString("utf8");
  // A high proportion of replacement characters means the file is binary.
  const replacements = (text.match(/\uFFFD/g) ?? []).length;
  if (replacements > Math.max(4, text.length * 0.01)) return "";
  return text.replace(/^\uFEFF/, "");
}

function hasNulByte(bytes: Uint8Array): boolean {
  for (let index = 0; index < Math.min(bytes.length, 4096); index += 1) {
    if (bytes[index] === 0) return true;
  }
  return false;
}

function containsAll(text: string, expected: string[] | undefined): ArtifactIssue[] {
  const issues: ArtifactIssue[] = [];
  for (const value of expected ?? []) {
    if (!value.trim()) continue;
    if (!text.toLocaleLowerCase().includes(value.toLocaleLowerCase())) {
      issues.push(issue("error", "required_text_missing", `Required text not found: ${value}`));
    }
  }
  return issues;
}

async function defaultPdfText(bytes: Uint8Array): Promise<string> {
  const module = await import("./pdf-attachments/pdfium.js");
  return await module.withPdfDocument(bytes, async (document) => {
    const pages = Math.min(document.info.pageCount, 40);
    const chunks: string[] = [];
    for (let page = 1; page <= pages; page += 1) chunks.push(document.pageText(page));
    return chunks.join("\n");
  });
}

function csvDelimiter(headerLine: string): string {
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestCount = 0;
  for (const candidate of candidates) {
    const count = headerLine.split(candidate).length;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function headerNames(line: string): string[] {
  return line.split(csvDelimiter(line)).map((cell) => cell.trim().replace(/^"|"$/g, "").toLocaleLowerCase());
}

async function validatePdf(
  path: string,
  bytes: Buffer,
  expectation: ArtifactExpectation,
  options: ArtifactValidationOptions,
): Promise<{ issues: ArtifactIssue[]; text: string }> {
  const issues: ArtifactIssue[] = [];
  const head = bytes.subarray(0, Math.min(bytes.length, 1024)).toString("latin1");
  if (!head.includes("%PDF-")) issues.push(issue("error", "pdf_header_missing", "File does not start with a PDF header."));
  const tail = (await readTail(path, 4096)).toString("latin1");
  if (!tail.includes("%%EOF")) issues.push(issue("error", "pdf_eof_missing", "PDF end-of-file marker is missing; the document may be truncated."));
  let text = "";
  const extracted = await (options.readPdfText ?? defaultPdfText)(new Uint8Array(bytes)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    issues.push(issue("warning", "pdf_text_unavailable", `PDF text could not be extracted: ${message}`));
    return "";
  });
  text = extracted;
  if (!text.trim() && !(expectation.requiredText ?? []).length) {
    issues.push(issue("warning", "pdf_without_text_layer", "PDF has no extractable text; it may be a scan."));
  }
  issues.push(...containsAll(text, expectation.requiredText));
  return { issues, text };
}

function decodeXmlText(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, "&");
}

function xmlValues(xml: string, tag: string): string[] {
  const values: string[] = [];
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  for (const match of xml.matchAll(pattern)) values.push(decodeXmlText(match[1] ?? ""));
  return values;
}

async function loadZip(path: string): Promise<JSZip | null> {
  const bytes = await readAll(path);
  try {
    return await JSZip.loadAsync(bytes);
  } catch {
    return null;
  }
}

async function zipEntryText(zip: JSZip, name: string): Promise<string | null> {
  const entry = zip.file(name);
  if (!entry) return null;
  return await entry.async("text");
}

function sheetNamesFromWorkbook(workbookXml: string): string[] {
  const names: string[] = [];
  for (const match of workbookXml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/gi)) {
    names.push(decodeXmlText(match[1] ?? ""));
  }
  return names;
}

function xlsxSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  for (const match of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
    strings.push(xmlValues(match[1] ?? "", "t").join(""));
  }
  return strings;
}

function xlsxRows(sheetXml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
    const cells: string[] = [];
    for (const cellMatch of (rowMatch[1] ?? "").matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
      const attributes = cellMatch[1] ?? "";
      const body = cellMatch[2] ?? "";
      const inline = xmlValues(body, "t").join("");
      if (inline) {
        cells.push(inline);
        continue;
      }
      const raw = xmlValues(body, "v")[0] ?? "";
      if (/\bt="s"/.test(attributes)) {
        const index = Number.parseInt(raw, 10);
        cells.push(Number.isFinite(index) ? sharedStrings[index] ?? "" : "");
      } else {
        cells.push(raw);
      }
    }
    if (cells.length) rows.push(cells);
    if (rows.length >= 500) break;
  }
  return rows;
}

async function validateOoxml(
  path: string,
  type: "xlsx" | "docx" | "pptx",
  expectation: ArtifactExpectation,
): Promise<{ issues: ArtifactIssue[]; text: string }> {
  const issues: ArtifactIssue[] = [];
  const zip = await loadZip(path);
  if (!zip) {
    return { issues: [issue("error", "ooxml_unreadable", "OOXML package could not be opened.")], text: "" };
  }
  const names = Object.keys(zip.files);
  const has = (name: string) => names.includes(name);
  if (!has("[Content_Types].xml")) {
    issues.push(issue("error", "ooxml_content_types_missing", "OOXML package is missing [Content_Types].xml."));
  }
  let text = "";
  if (type === "xlsx") {
    const workbookXml = await zipEntryText(zip, "xl/workbook.xml");
    if (!workbookXml) {
      issues.push(issue("error", "xlsx_workbook_missing", "XLSX package is missing xl/workbook.xml."));
    } else {
      const sheetNames = sheetNamesFromWorkbook(workbookXml);
      if (sheetNames.length === 0) issues.push(issue("error", "xlsx_no_sheets", "Workbook has no sheets."));
      for (const required of expectation.requiredSheets ?? []) {
        if (!sheetNames.some((name) => name.toLocaleLowerCase() === required.toLocaleLowerCase())) {
          issues.push(issue("error", "xlsx_sheet_missing", `Required sheet not found: ${required}`));
        }
      }
      const sharedStrings = xlsxSharedStrings(await zipEntryText(zip, "xl/sharedStrings.xml"));
      const firstSheetXml = await zipEntryText(zip, "xl/worksheets/sheet1.xml");
      if (!firstSheetXml) {
        issues.push(issue("error", "xlsx_first_sheet_missing", "XLSX package has no readable first worksheet."));
      } else {
        const rows = xlsxRows(firstSheetXml, sharedStrings);
        if (rows.length === 0 || rows.every((row) => row.every((cell) => !cell.trim()))) {
          issues.push(issue("warning", "xlsx_empty", `Sheet "${sheetNames[0] ?? "1"}" is empty.`));
        }
        if ((expectation.requiredHeaders ?? []).length && rows.length > 0) {
          const namesInHeader = new Set((rows[0] ?? []).map((cell) => cell.trim().toLocaleLowerCase()));
          for (const header of expectation.requiredHeaders ?? []) {
            if (!namesInHeader.has(header.trim().toLocaleLowerCase())) {
              issues.push(issue("error", "xlsx_header_missing", `Required header not found: ${header}`));
            }
          }
        }
        text = rows.flat().join(" ");
      }
    }
  }
  if (type === "docx") {
    const xml = await zipEntryText(zip, "word/document.xml");
    if (!xml) {
      issues.push(issue("error", "docx_document_missing", "DOCX package is missing word/document.xml."));
    } else {
      text = xmlValues(xml, "w:t").join(" ").replace(/\s+/g, " ").trim();
      if (!text) {
        text = xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      }
      if (!text) issues.push(issue("warning", "docx_empty", "Document has no visible text."));
    }
  }
  if (type === "pptx") {
    const slides = names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    if (slides.length === 0) issues.push(issue("error", "pptx_slides_missing", "PPTX package contains no slides."));
    const chunks: string[] = [];
    for (const name of slides.slice(0, 40)) {
      const xml = await zipEntryText(zip, name);
      if (xml) chunks.push(xmlValues(xml, "a:t").join(" "));
    }
    text = chunks.join(" ").replace(/\s+/g, " ").trim();
  }
  issues.push(...containsAll(text, expectation.requiredText));
  return { issues, text };
}

async function validateCsv(
  bytes: Buffer,
  expectation: ArtifactExpectation,
): Promise<{ issues: ArtifactIssue[]; text: string }> {
  const issues: ArtifactIssue[] = [];
  const text = decodeText(new Uint8Array(bytes));
  if (!text.trim()) {
    issues.push(issue("error", "csv_empty", "CSV file is empty."));
    return { issues, text };
  }
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) issues.push(issue("warning", "csv_no_rows", "CSV has a header but no data rows."));
  const delimiter = csvDelimiter(lines[0] ?? "");
  const columnCounts = lines.slice(0, 50).map((line) => line.split(delimiter).length);
  if (new Set(columnCounts).size > 1) {
    issues.push(issue("warning", "csv_inconsistent_columns", "CSV rows have inconsistent column counts."));
  }
  if ((expectation.requiredHeaders ?? []).length) {
    const names = headerNames(lines[0] ?? "");
    for (const header of expectation.requiredHeaders ?? []) {
      if (!names.includes(header.trim().toLocaleLowerCase())) {
        issues.push(issue("error", "csv_header_missing", `Required header not found: ${header}`));
      }
    }
  }
  issues.push(...containsAll(text, expectation.requiredText));
  return { issues, text };
}

function validateHtml(
  bytes: Buffer,
  expectation: ArtifactExpectation,
): { issues: ArtifactIssue[]; text: string } {
  const issues: ArtifactIssue[] = [];
  const text = decodeText(new Uint8Array(bytes));
  if (!text.trim()) issues.push(issue("error", "html_empty", "HTML file is empty."));
  if (!/<(?:!doctype|html|body|main|div|table|p)\b/i.test(text)) {
    issues.push(issue("warning", "html_structure_missing", "HTML file has no recognizable document structure."));
  }
  issues.push(...containsAll(text, expectation.requiredText));
  return { issues, text };
}

function validateJson(
  bytes: Buffer,
  expectation: ArtifactExpectation,
): { issues: ArtifactIssue[]; text: string } {
  const issues: ArtifactIssue[] = [];
  const text = decodeText(new Uint8Array(bytes));
  try {
    JSON.parse(text);
  } catch {
    issues.push(issue("error", "json_invalid", "JSON document is not valid."));
  }
  issues.push(...containsAll(text, expectation.requiredText));
  return { issues, text };
}

function validateText(
  bytes: Buffer,
  expectation: ArtifactExpectation,
): { issues: ArtifactIssue[]; text: string } {
  const issues: ArtifactIssue[] = [];
  if (hasNulByte(new Uint8Array(bytes))) {
    issues.push(issue("error", "text_binary", "Text artifact contains binary data."));
  }
  const text = decodeText(new Uint8Array(bytes));
  if (!text.trim()) issues.push(issue("error", "text_empty", "Text artifact is empty."));
  issues.push(...containsAll(text, expectation.requiredText));
  return { issues, text };
}

function validateImage(bytes: Buffer): { issues: ArtifactIssue[]; text: string } {
  const issues: ArtifactIssue[] = [];
  const head = bytes.subarray(0, 16);
  const isPng = head[0] === 0x89 && head.toString("latin1", 1, 4) === "PNG";
  const isJpeg = head[0] === 0xff && head[1] === 0xd8;
  const isGif = head.toString("latin1", 0, 3) === "GIF";
  const isWebp = head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP";
  const isBmp = head.toString("latin1", 0, 2) === "BM";
  if (!isPng && !isJpeg && !isGif && !isWebp && !isBmp) {
    issues.push(issue("error", "image_signature_invalid", "Image signature is not recognized."));
  }
  return { issues, text: "" };
}

export async function validateArtifact(
  path: string,
  expectation: ArtifactExpectation = {},
  options: ArtifactValidationOptions = {},
): Promise<ArtifactValidation> {
  const expectedType = expectation.type && expectation.type !== "any"
    ? expectation.type
    : artifactTypeForPath(path);
  const issues: ArtifactIssue[] = [];
  let stats;
  try {
    stats = await lstat(path);
  } catch {
    return {
      path,
      type: expectedType,
      exists: false,
      bytes: 0,
      status: "failed",
      issues: [issue("error", "artifact_missing", "Expected artifact was not created.")],
    };
  }
  if (stats.isSymbolicLink()) {
    return {
      path,
      type: expectedType,
      exists: true,
      bytes: stats.size,
      status: "failed",
      issues: [issue("error", "artifact_symlink", "Artifact is a symbolic link; refusing to validate it.")],
    };
  }
  if (!stats.isFile()) {
    return {
      path,
      type: expectedType,
      exists: true,
      bytes: stats.size,
      status: "failed",
      issues: [issue("error", "artifact_not_file", "Artifact path is not a regular file.")],
    };
  }
  const minBytes = expectation.minBytes ?? DEFAULT_MIN_BYTES[expectedType] ?? 1;
  if (stats.size < minBytes) {
    issues.push(issue("error", "artifact_too_small", `Artifact is smaller than ${minBytes} bytes.`));
  }
  const head = await readHead(path, 64);
  const detected = (() => {
    if (head.toString("latin1", 0, 5) === "%PDF-") return "pdf";
    if (head.toString("latin1", 0, 2) === "PK") return artifactTypeForPath(path);
    const magic = head.toString("latin1", 0, 16);
    if (magic.startsWith("\u0089PNG") || magic.startsWith("\u00ff\u00d8") || magic.startsWith("GIF") || magic.startsWith("RIFF") || magic.startsWith("BM")) return "image";
    return artifactTypeForPath(path);
  })();
  if (expectation.type && expectation.type !== "any" && detected !== expectation.type) {
    issues.push(issue("error", "artifact_type_mismatch", `Expected ${expectation.type} but found ${detected}.`));
  }

  const bytes = await readAll(path);
  let text = "";
  try {
    switch (expectedType) {
      case "pdf": {
        const result = await validatePdf(path, bytes, expectation, options);
        issues.push(...result.issues);
        text = result.text;
        break;
      }
      case "xlsx":
      case "docx":
      case "pptx": {
        const result = await validateOoxml(path, expectedType, expectation);
        issues.push(...result.issues);
        text = result.text;
        break;
      }
      case "csv": {
        const result = await validateCsv(bytes, expectation);
        issues.push(...result.issues);
        text = result.text;
        break;
      }
      case "html": {
        const result = validateHtml(bytes, expectation);
        issues.push(...result.issues);
        text = result.text;
        break;
      }
      case "json": {
        const result = validateJson(bytes, expectation);
        issues.push(...result.issues);
        text = result.text;
        break;
      }
      case "image": {
        const result = validateImage(bytes);
        issues.push(...result.issues);
        text = result.text;
        break;
      }
      case "text":
      case "any": {
        const result = validateText(bytes, expectation);
        issues.push(...result.issues);
        text = result.text;
        break;
      }
      default:
        issues.push(issue("warning", "unknown_artifact_type", `No specific validator for type "${expectedType}".`));
        if ((expectation.requiredText ?? []).length) {
          const result = validateText(bytes, expectation);
          issues.push(...result.issues);
          text = result.text;
        }
        break;
    }
  } catch (error) {
    issues.push(issue("error", "artifact_validation_error", error instanceof Error ? error.message : String(error)));
  }

  return {
    path,
    type: expectedType,
    exists: true,
    bytes: stats.size,
    status: statusOf(issues),
    issues,
    ...(text.trim() ? { textSample: text.replace(/\s+/g, " ").trim().slice(0, 500) } : {}),
  };
}

export function summarizeArtifactValidations(artifacts: ArtifactValidation[]): ArtifactValidationSummary {
  if (artifacts.length === 0) {
    return {
      status: "failed",
      artifacts,
      issues: [issue("error", "no_artifacts", "The task completed without producing any artifact.")],
    };
  }
  const issues = artifacts.flatMap((artifact) => artifact.issues);
  return { status: statusOf(issues), artifacts, issues };
}
