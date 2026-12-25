import { assertBoundedOfficePackage, type ZipLimits } from "@openwork/workbook";

import type { OfficeKind } from "./office-frame-protocol";

const MEBIBYTE = 1024 * 1024;

export const OFFICE_PREVIEW_LIMITS: ZipLimits = {
  compressedBytes: 64 * MEBIBYTE,
  entries: 4_000,
  entryUncompressedBytes: 32 * MEBIBYTE,
  totalUncompressedBytes: 256 * MEBIBYTE,
  compressionRatio: Number.POSITIVE_INFINITY,
};

const MAIN_FOLDER: Record<OfficeKind, string> = { document: "word/", slides: "ppt/" };

export async function assertPreviewableOfficeFile(kind: OfficeKind, data: ArrayBuffer) {
  const entries = await assertBoundedOfficePackage(new Uint8Array(data), OFFICE_PREVIEW_LIMITS);
  if (!entries.some((entry) => entry.name.startsWith(MAIN_FOLDER[kind]))) {
    throw new Error("The file is not the Office format its name says.");
  }
}

/** Formats the renderers read. Legacy binary and non-Microsoft files are not among them. */
export function officeKindForPath(path: string): OfficeKind | null {
  if (/\.docx$/i.test(path)) return "document";
  if (/\.(?:pptx|pptm|potx)$/i.test(path)) return "slides";
  return null;
}
