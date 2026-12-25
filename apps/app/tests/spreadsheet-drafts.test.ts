import { expect, test } from "bun:test";

import { knownFileVersion, rememberSavedVersion, spreadsheetDraftKey, useSpreadsheetDrafts } from "../src/react-app/domains/session/artifacts/spreadsheet-drafts";

const sheets = (value: string) => [{ name: "A", hidden: false, rows: [[value]] }];

test("discards only the drafts of the files being closed", () => {
  const { setDraft, discardDrafts } = useSpreadsheetDrafts.getState();
  const [a, b] = [spreadsheetDraftKey("w", "file:a.xlsx"), spreadsheetDraftKey("w", "file:b.xlsx")];
  setDraft(a, { sheets: sheets("2"), base: sheets("1") });
  setDraft(b, { sheets: sheets("3"), base: sheets("1") });
  discardDrafts([a]);
  expect(Object.keys(useSpreadsheetDrafts.getState().drafts)).toEqual([b]);
});

test("uses the saved time only for the version that was saved", () => {
  const key = spreadsheetDraftKey("w", "file:c.xlsx");
  expect(knownFileVersion(key, 10)).toBe(10);
  rememberSavedVersion(key, 10, 11);
  expect(knownFileVersion(key, 10)).toBe(11);
  expect(knownFileVersion(key, 50)).toBe(50);
});
