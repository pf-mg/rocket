import { describe, expect, test } from "bun:test";
import { buildZip, utf8Bytes } from "@openwork/workbook";

import { officeFrameDocument, officeFramePolicy, OFFICE_PREVIEW_SANDBOX } from "../src/react-app/domains/session/artifacts/office/office-frame-document";
import { parseOfficeFrameEvent, safeOfficeLink } from "../src/react-app/domains/session/artifacts/office/office-frame-protocol";
import { assertPreviewableOfficeFile, officeKindForPath } from "../src/react-app/domains/session/artifacts/office/office-package-check";
import { replaceSymbolCharacters } from "../src/react-app/domains/session/artifacts/office/document-fonts";

async function officeFile(files: Record<string, string>, change?: (bytes: Uint8Array) => Uint8Array): Promise<ArrayBuffer> {
  const zip = await buildZip(Object.entries(files).map(([name, text]) => ({ name, data: utf8Bytes(text) })));
  const bytes = change ? change(zip) : zip;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe("office preview isolation", () => {
  test("runs in an opaque origin, without the app's own", () => {
    expect(OFFICE_PREVIEW_SANDBOX.split(" ")).toEqual(["allow-scripts"]);
  });

  test("allows only the nonce-bearing script and no network", () => {
    const policy = officeFramePolicy("abc");
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'nonce-abc'");
    expect(policy).not.toContain("connect-src");
    expect(policy).not.toMatch(/https?:|\*|script-src[^;]*unsafe/);
  });

  test("keeps the inlined script inside its element", () => {
    const html = officeFrameDocument({ script: 'x="</script><!--<script>"', nonce: "abc", colorScheme: "light" });
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain("<!--");
  });

  test("ignores malformed frame messages and unsafe links", () => {
    expect(parseOfficeFrameEvent({ type: "loaded", extra: 1 })).toEqual({ type: "loaded" });
    for (const value of [null, "loaded", {}, { type: "eval" }, { type: "scale", scale: "2" }, { type: "scale", scale: Number.NaN }]) {
      expect(parseOfficeFrameEvent(value)).toBeNull();
    }
    expect(safeOfficeLink("https://example.com/a")).toBe("https://example.com/a");
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "openwork://x", "data:text/html,x", "/relative", 3]) {
      expect(parseOfficeFrameEvent({ type: "link", url })).toBeNull();
    }
  });
});

describe("office file check", () => {
  test("picks only the formats the renderers read", () => {
    expect(officeKindForPath("a/Relatório.DOCX")).toBe("document");
    expect(officeKindForPath("deck.pptx")).toBe("slides");
    for (const path of ["old.doc", "old.ppt", "deck.key", "deck.odp", "sheet.xlsx"]) expect(officeKindForPath(path)).toBeNull();
  });

  test("accepts a matching package and refuses another format", async () => {
    const data = await officeFile({ "word/document.xml": "<w:document/>" });
    await assertPreviewableOfficeFile("document", data);
    await expect(assertPreviewableOfficeFile("slides", data)).rejects.toThrow("not the Office format");
    await expect(assertPreviewableOfficeFile("document", new ArrayBuffer(8))).rejects.toThrow();
  });

  test("refuses DTDs", async () => {
    const data = await officeFile({ "word/document.xml": '<!DOCTYPE a [<!ENTITY b "c">]><a>&b;</a>' });
    await expect(assertPreviewableOfficeFile("document", data)).rejects.toThrow("DTD");
  });

  test("refuses an entry that inflates past its declared size", async () => {
    const data = await officeFile({ "word/document.xml": "<a>" + "0123456789".repeat(500) + "</a>" }, (bytes) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const central = view.getUint32(bytes.byteLength - 22 + 16, true);
      view.setUint32(22, 100, true);
      view.setUint32(central + 24, 100, true);
      return bytes;
    });
    await expect(assertPreviewableOfficeFile("document", data)).rejects.toThrow("inflated beyond");
  });

  test("refuses an archive comment, which could hide a second directory", async () => {
    const data = await officeFile({ "word/document.xml": "<a/>" }, (bytes) => {
      const commented = new Uint8Array(bytes.byteLength + 4);
      commented.set(bytes);
      new DataView(commented.buffer).setUint16(bytes.byteLength - 2, 4, true);
      return commented;
    });
    await expect(assertPreviewableOfficeFile("document", data)).rejects.toThrow("comment");
  });
});

test("Word's symbol-font bullets become ordinary characters", () => {
  expect(replaceSymbolCharacters('content: "\uf0b7\\9"; \uf0fc x')).toBe('content: "•\\9"; ✓ x');
});
