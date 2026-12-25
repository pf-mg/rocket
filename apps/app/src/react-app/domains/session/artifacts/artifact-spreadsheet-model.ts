import { cellInputFromText, openXlsxWorkbook, sheetGridRows, writeXlsxWorkbook } from "@openwork/workbook";

import { t } from "@/i18n";
import type { Data } from "./open-target";

export type SpreadsheetRows = string[][];

function extension(name: string) {
  const clean = name.toLowerCase().split(/[?#]/)[0] ?? name.toLowerCase();
  const index = clean.lastIndexOf(".");
  
  return index >= 0 ? clean.slice(index + 1) : "";
}

function delimiterForName(name: string) {
  return extension(name) === "tsv" ? "\t" : ",";
}

function parseDelimited(content: string, delimiter: string): SpreadsheetRows {
  const rows: SpreadsheetRows = [];

  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    const next = content[index + 1];

    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
      continue;
    }

    if (char === delimiter) {
      row.push(cell);
      cell = "";
      continue;
    }

    if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }

    if (char === "\r") {
      continue;
    }

    cell += char;
  }

  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.length ? rows : [[""]];
}

function serializeDelimited(rows: SpreadsheetRows, delimiter: string) {
  return rows
    .map((row) => row.map((value) => {
      const cell = String(value ?? "");

      if (!cell.includes(delimiter) && !/["\r\n]/.test(cell)) {
        return cell;
      }
      
      return `"${cell.replace(/"/g, '""')}"`;
    }).join(delimiter))
    .join("\n") + "\n";
}

function unsupportedWorkbookMessage(ext: string) {
  if (ext === "xls") return t("sheet.unsupported_xls");
  if (ext === "ods") return t("sheet.unsupported_ods");
  return null;
}

function workbookBytes(content: Data): Uint8Array {
  return new Uint8Array(content.kind === "binary" ? content.data : new ArrayBuffer(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);

  copy.set(bytes);

  return copy.buffer;
}

export type SpreadsheetSheet = {
  name: string;
  hidden: boolean;
  rows: SpreadsheetRows;
  /** Why the sheet cannot be shown. Its rows are empty, so the workbook must not be saved. */
  error?: string;
};

export type SpreadsheetWorkbook = {
  sheets: SpreadsheetSheet[];
  omittedSheets: number;
};

function isDelimited(ext: string) {
  return ext === "csv" || ext === "tsv";
}

/**
 * Every sheet as a dense grid anchored at A1, so cell positions survive a
 * save. Values are the stored values: numbers as written, booleans as
 * TRUE/FALSE, date-formatted serials as ISO dates, formulas by their last
 * calculated result. A delimited file is a single unnamed sheet.
 */
export async function parseWorkbook(input: { name: string; content: Data }): Promise<SpreadsheetWorkbook> {
  const ext = extension(input.name);

  if (isDelimited(ext)) {
    const rows = parseDelimited(input.content.kind === "text" ? input.content.data : "", delimiterForName(input.name));
    return { sheets: [{ name: "", hidden: false, rows }], omittedSheets: 0 };
  }

  const unsupported = unsupportedWorkbookMessage(ext);
  if (unsupported) throw new Error(unsupported);

  const workbook = await openXlsxWorkbook(workbookBytes(input.content));
  const sheets: SpreadsheetSheet[] = [];
  for (const info of workbook.sheets) {
    const sheet = { name: info.name, hidden: info.hidden };
    try {
      const data = await workbook.readSheet(info);
      if (data.omittedCells > 0) throw new Error(t("sheet.parse_failed"));
      sheets.push({ ...sheet, rows: sheetGridRows(data) });
    } catch (error) {
      sheets.push({ ...sheet, rows: [[""]], error: error instanceof Error ? error.message : t("sheet.parse_failed") });
    }
  }
  return { sheets, omittedSheets: workbook.omittedSheets };
}

/** Rows of the first sheet. */
export async function parseSpreadsheet(input: { name: string; content: Data }): Promise<SpreadsheetRows> {
  const [sheet] = (await parseWorkbook(input)).sheets;
  if (sheet.error) throw new Error(sheet.error);
  return sheet.rows;
}

/**
 * Writes the edited grids back. Delimited files stay text; workbooks keep their
 * sheets and order, and cells keep their value types (canonical numbers, TRUE
 * and FALSE) instead of turning every value into text. Text is never turned
 * into a formula: the editor cannot tell typed formulas from imported text, so
 * nothing saved here is executable.
 */
export async function serializeWorkbook(name: string, sheets: Array<{ name: string; rows: SpreadsheetRows }>): Promise<Data> {
  const ext = extension(name);

  if (isDelimited(ext)) {
    return { kind: "text", data: serializeDelimited(sheets[0]?.rows ?? [], delimiterForName(name)) };
  }

  const unsupported = unsupportedWorkbookMessage(ext);
  if (unsupported) throw new Error(unsupported);

  const { bytes } = await writeXlsxWorkbook(sheets.map((sheet) => ({
    name: sheet.name,
    header: false,
    rows: sheet.rows.map((row) => row.map((value) => cellInputFromText(String(value ?? "")))),
  })));

  return { kind: "binary", data: toArrayBuffer(bytes) };
}

export function serializeSpreadsheet(name: string, rows: SpreadsheetRows): Promise<Data> {
  return serializeWorkbook(name, [{ name: "Sheet1", rows }]);
}
