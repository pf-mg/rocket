import { describe, expect, test } from "bun:test";

import { csvExportFileName, rowsToCsv } from "../src/components/markdown/table-export";

describe("CSV table export", () => {
  test("quotes cells with commas, quotes, and line breaks", () => {
    expect(rowsToCsv([
      ["Name", "Notes"],
      ["Ada", 'Said "hello", then left'],
      ["Grace", "Line one\nLine two"],
    ])).toBe(
      'Name,Notes\r\nAda,"Said ""hello"", then left"\r\nGrace,Line one Line two',
    );
  });

  test("uses a timestamped file name", () => {
    expect(csvExportFileName(new Date(2026, 11, 3, 9, 7, 5))).toBe("tabela-2026-12-03-09-07-05.csv");
  });
});
