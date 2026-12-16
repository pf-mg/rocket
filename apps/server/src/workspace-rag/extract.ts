import { createHash } from "node:crypto";
import { extname } from "node:path";
import JSZip from "jszip";
import { withPdfDocument } from "../pdf-attachments/pdfium.js";
import type { RagSegment } from "./chunk.js";
import {
  SUPPORTED_ARCHIVE_EXTENSIONS,
  SUPPORTED_OFFICE_EXTENSIONS,
  SUPPORTED_TEXT_EXTENSIONS,
} from "./types.js";

export const MAX_RAG_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 500 * 1024 * 1024;
export const MAX_ZIP_MEMBER_BYTES = 100 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 5000;
export const MAX_EXTRACTED_TEXT_CHARS = 8_000_000;

export type ExtractedPart = {
  /** Workspace-relative path, or virtual `<zip>!<member>` for ZIP members. */
  path: string;
  /** Source file path on disk (the ZIP itself for members). */
  sourcePath: string;
  sha256: string;
  size: number;
  segments: RagSegment[];
  skippedReason?: string;
  error?: string;
};

export type ExtractSourceResult = {
  parts: ExtractedPart[];
  skippedReason?: string;
  error?: string;
};

export type ExtractOptions = {
  maxFileBytes?: number;
  maxZipUncompressedBytes?: number;
  maxZipMemberBytes?: number;
  maxZipEntries?: number;
};

const IGNORED_BASENAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const IGNORED_DIR_SEGMENTS = new Set(["__MACOSX", ".git", "node_modules"]);
const SECRET_BASENAME_PATTERNS = [
  /^\.env(\..+)?$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
  /^credentials(\.json)?$/i,
  /^secrets?(\.json|\.ya?ml|\.txt)?$/i,
];

export function isSecretOrInternalPath(relativePath: string): boolean {
  const segments = relativePath.replace(/\\/g, "/").split("/");
  if (segments.some((segment) => segment === ".rocket" || segment === ".opencode" || segment === ".git" || segment === "node_modules")) return true;
  const base = segments[segments.length - 1] ?? "";
  if (IGNORED_BASENAMES.has(base)) return true;
  return SECRET_BASENAME_PATTERNS.some((pattern) => pattern.test(base));
}

export function isSupportedExtension(extension: string): boolean {
  const ext = extension.toLowerCase();
  return SUPPORTED_TEXT_EXTENSIONS.has(ext) || SUPPORTED_OFFICE_EXTENSIONS.has(ext) || SUPPORTED_ARCHIVE_EXTENSIONS.has(ext);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function stripXml(xml: string): string {
  return xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/a:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function sortedEntries(zip: JSZip): JSZip.JSZipObject[] {
  const files: JSZip.JSZipObject[] = [];
  zip.forEach((relativePath, entry) => {
    if (!entry.dir) files.push(entry);
  });
  return files.sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" }));
}

async function extractDocx(bytes: Buffer): Promise<RagSegment[]> {
  const zip = await JSZip.loadAsync(bytes);
  const entries = sortedEntries(zip).filter((entry) =>
    entry.name === "word/document.xml"
    || /^word\/header\d+\.xml$/.test(entry.name)
    || /^word\/footer\d+\.xml$/.test(entry.name)
    || entry.name === "word/footnotes.xml"
    || entry.name === "word/endnotes.xml");
  const segments: RagSegment[] = [];
  for (const entry of entries) {
    const text = stripXml(await entry.async("string"));
    if (text) {
      segments.push({
        text,
        locator: entry.name === "word/document.xml" ? { heading: "documento" } : { heading: entry.name.replace(/^word\//, "").replace(/\.xml$/, "") },
      });
    }
  }
  return segments;
}

async function extractPptx(bytes: Buffer): Promise<RagSegment[]> {
  const zip = await JSZip.loadAsync(bytes);
  const entries = sortedEntries(zip).filter((entry) =>
    /^ppt\/slides\/slide\d+\.xml$/.test(entry.name) || /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(entry.name));
  const segments: RagSegment[] = [];
  for (const entry of entries) {
    const text = stripXml(await entry.async("string"));
    if (!text) continue;
    const match = entry.name.match(/(\d+)\.xml$/);
    const slide = match?.[1] ? Number(match[1]) : undefined;
    segments.push({ text, locator: slide ? { slide } : undefined });
  }
  return segments;
}

type WorkbookModule = typeof import("@openwork/workbook");
let workbookModulePromise: Promise<WorkbookModule> | null = null;

async function loadWorkbook(): Promise<WorkbookModule> {
  // Load lazily: a missing workbook build must not prevent the embedded
  // Node server from starting. Only .xlsx extraction depends on it.
  workbookModulePromise ??= import("@openwork/workbook").catch((error) => {
    workbookModulePromise = null;
    throw error;
  });
  return await workbookModulePromise;
}

async function extractXlsx(bytes: Buffer): Promise<RagSegment[]> {
  const { openXlsxWorkbook, renderSheetTable } = await loadWorkbook();
  const workbook = await openXlsxWorkbook(bytes);
  const segments: RagSegment[] = [];
  for (const info of workbook.sheets) {
    const sheet = await workbook.readSheet(info);
    if (sheet.cells.length === 0) continue;
    const table = renderSheetTable(sheet, { maxRows: 5000, maxColumns: 80, maxCellChars: 500 });
    if (table.text.trim()) {
      segments.push({ text: `Planilha: ${info.name}\n${table.text}`, locator: { sheet: info.name } });
    }
  }
  return segments;
}

async function extractPdf(bytes: Uint8Array): Promise<RagSegment[]> {
  return await withPdfDocument(bytes, async (document) => {
    const segments: RagSegment[] = [];
    for (let page = 1; page <= document.info.pageCount; page += 1) {
      const text = document.pageText(page).trim();
      if (text) segments.push({ text, locator: { page } });
    }
    return segments;
  });
}

function sliceText(text: string): string {
  return text.length > MAX_EXTRACTED_TEXT_CHARS ? text.slice(0, MAX_EXTRACTED_TEXT_CHARS) : text;
}

async function extractSingle(path: string, extension: string, bytes: Uint8Array): Promise<RagSegment[]> {
  const ext = extension.toLowerCase();
  if (SUPPORTED_TEXT_EXTENSIONS.has(ext)) {
    const text = Buffer.from(bytes).toString("utf8").replace(/\u0000/g, "");
    return text.trim() ? [{ text: sliceText(text) }] : [];
  }
  if (ext === ".pdf") return await extractPdf(bytes);
  if (ext === ".docx") return await extractDocx(Buffer.from(bytes));
  if (ext === ".pptx") return await extractPptx(Buffer.from(bytes));
  if (ext === ".xlsx") return await extractXlsx(Buffer.from(bytes));
  throw new Error(`Unsupported extension: ${extension}`);
}

function ignoredZipEntry(name: string): boolean {
  const normalized = name.replace(/\\/g, "/");
  if (!normalized || normalized.endsWith("/")) return true;
  if (normalized.startsWith("__MACOSX/") || normalized.includes("/__MACOSX/")) return true;
  if (normalized.split("/").some((segment) => IGNORED_DIR_SEGMENTS.has(segment))) return true;
  const base = normalized.split("/").pop() ?? "";
  return IGNORED_BASENAMES.has(base);
}

function sanitizeMemberName(name: string): string {
  return name
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .join("/");
}

type ZipEntryInternals = {
  _data?: {
    uncompressedSize?: number;
    compressedSize?: number;
    encrypted?: boolean;
  };
};

function entryMeta(entry: JSZip.JSZipObject): { uncompressedSize: number | null; encrypted: boolean } {
  const data = (entry as unknown as ZipEntryInternals)._data;
  const size = typeof data?.uncompressedSize === "number" ? data.uncompressedSize : null;
  return { uncompressedSize: size, encrypted: data?.encrypted === true };
}

export async function extractSource(
  sourcePath: string,
  bytes: Uint8Array,
  options: ExtractOptions = {},
): Promise<ExtractSourceResult> {
  const maxFileBytes = options.maxFileBytes ?? MAX_RAG_FILE_BYTES;
  const maxZipUncompressedBytes = options.maxZipUncompressedBytes ?? MAX_ZIP_UNCOMPRESSED_BYTES;
  const maxZipMemberBytes = options.maxZipMemberBytes ?? MAX_ZIP_MEMBER_BYTES;
  const maxZipEntries = options.maxZipEntries ?? MAX_ZIP_ENTRIES;
  if (bytes.byteLength > maxFileBytes) {
    return { parts: [], skippedReason: `Arquivo acima do limite de ${Math.round(maxFileBytes / (1024 * 1024))} MB` };
  }
  const extension = extname(sourcePath).toLowerCase();
  const sourceSha = sha256(bytes);

  if (!SUPPORTED_ARCHIVE_EXTENSIONS.has(extension)) {
    try {
      const segments = await extractSingle(sourcePath, extension, bytes);
      if (segments.length === 0) {
        return { parts: [], skippedReason: extension === ".pdf" ? "PDF sem texto extraível (possivelmente escaneado)" : "Sem texto útil" };
      }
      return {
        parts: [{ path: sourcePath, sourcePath, sha256: sourceSha, size: bytes.byteLength, segments }],
      };
    } catch (error) {
      return { parts: [], error: error instanceof Error ? error.message : String(error) };
    }
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch (error) {
    return { parts: [], error: `ZIP inválido: ${error instanceof Error ? error.message : String(error)}` };
  }
  const entries = sortedEntries(zip).filter((entry) => !ignoredZipEntry(entry.name));
  if (entries.length > maxZipEntries) {
    return { parts: [], skippedReason: `ZIP excede o limite de ${maxZipEntries} entradas` };
  }

  const parts: ExtractedPart[] = [];
  let totalUncompressed = 0;
  for (const entry of entries) {
    const memberPath = sanitizeMemberName(entry.name);
    if (!memberPath) continue;
    const virtualPath = `${sourcePath}!${memberPath}`;
    const meta = entryMeta(entry);
    if (meta.encrypted) {
      parts.push({
        path: virtualPath,
        sourcePath,
        sha256: "",
        size: 0,
        segments: [],
        skippedReason: "Entrada criptografada no ZIP",
      });
      continue;
    }
    if (meta.uncompressedSize !== null) {
      if (meta.uncompressedSize > maxZipMemberBytes) {
        parts.push({
          path: virtualPath,
          sourcePath,
          sha256: "",
          size: meta.uncompressedSize,
          segments: [],
          skippedReason: "Membro do ZIP acima do limite de tamanho",
        });
        continue;
      }
      if (totalUncompressed + meta.uncompressedSize > maxZipUncompressedBytes) {
        return { parts, skippedReason: "ZIP excede o limite de descompressão total" };
      }
    }
    const memberExtension = extname(memberPath).toLowerCase();
    if (SUPPORTED_ARCHIVE_EXTENSIONS.has(memberExtension)) {
      parts.push({
        path: virtualPath,
        sourcePath,
        sha256: "",
        size: meta.uncompressedSize ?? 0,
        segments: [],
        skippedReason: "ZIPs aninhados não são suportados",
      });
      continue;
    }
    if (!isSupportedExtension(memberExtension)) continue;
    if (isSecretOrInternalPath(memberPath)) continue;
    let memberBytes: Uint8Array;
    try {
      memberBytes = await entry.async("uint8array");
    } catch (error) {
      parts.push({
        path: virtualPath,
        sourcePath,
        sha256: "",
        size: meta.uncompressedSize ?? 0,
        segments: [],
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (memberBytes.byteLength > maxZipMemberBytes) {
      parts.push({
        path: virtualPath,
        sourcePath,
        sha256: "",
        size: memberBytes.byteLength,
        segments: [],
        skippedReason: "Membro do ZIP acima do limite de tamanho",
      });
      continue;
    }
    totalUncompressed += memberBytes.byteLength;
    if (totalUncompressed > maxZipUncompressedBytes) {
      return { parts, skippedReason: "ZIP excede o limite de descompressão total" };
    }
    const memberSha = sha256(memberBytes);
    try {
      const segments = await extractSingle(memberPath, memberExtension, memberBytes);
      if (segments.length === 0) {
        parts.push({
          path: virtualPath,
          sourcePath,
          sha256: memberSha,
          size: memberBytes.byteLength,
          segments: [],
          skippedReason: memberExtension === ".pdf" ? "PDF sem texto extraível (possivelmente escaneado)" : "Sem texto útil",
        });
        continue;
      }
      parts.push({
        path: virtualPath,
        sourcePath,
        sha256: memberSha,
        size: memberBytes.byteLength,
        segments,
      });
    } catch (error) {
      parts.push({
        path: virtualPath,
        sourcePath,
        sha256: memberSha,
        size: memberBytes.byteLength,
        segments: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (parts.length === 0) {
    return { parts: [], skippedReason: "ZIP sem arquivos suportados" };
  }
  return { parts };
}
