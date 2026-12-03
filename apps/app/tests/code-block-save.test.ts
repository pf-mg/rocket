import { describe, expect, test } from "bun:test";

import {
  codeExportFileName,
  extensionForLanguage,
} from "../src/components/markdown/code-block-save";

describe("code block save", () => {
  test("maps common code fence languages to file extensions", () => {
    expect(extensionForLanguage("ts")).toBe("ts");
    expect(extensionForLanguage("language-tsx")).toBe("tsx");
    expect(extensionForLanguage("Python")).toBe("py");
    expect(extensionForLanguage("sh")).toBe("sh");
    expect(extensionForLanguage("unknown-language")).toBe("txt");
    expect(extensionForLanguage(null)).toBe("txt");
  });

  test("builds a timestamped file name", () => {
    expect(codeExportFileName("ts", new Date(2026, 11, 3, 9, 7, 5))).toBe(
      "codigo-2026-12-03-09-07-05.ts",
    );
  });
});
