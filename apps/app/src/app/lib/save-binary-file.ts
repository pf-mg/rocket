import { saveFile, writeBinaryFile } from "./desktop";
import { downloadBinaryAsFile } from "./download";
import { isElectronRuntime } from "./runtime-env";

export type SaveBinaryFileInput = {
  filename: string;
  data: ArrayBuffer;
  mimeType: string;
  title?: string;
  filters?: { name: string; extensions: string[] }[];
};

/**
 * Ask the user where to save a binary artifact in the desktop app, and fall
 * back to the browser download flow on the web build.
 *
 * Returns false when the save dialog is cancelled.
 */
export async function saveBinaryFile(input: SaveBinaryFileInput): Promise<boolean> {
  if (!isElectronRuntime()) {
    downloadBinaryAsFile(input.filename, input.data, input.mimeType);
    return true;
  }

  const path = await saveFile({
    title: input.title,
    defaultPath: input.filename,
    filters: input.filters,
  });
  if (!path) return false;

  const result = await writeBinaryFile({ path, bytes: input.data });
  if (!result.ok) {
    throw new Error(result.stderr || result.stdout || "Could not write the file.");
  }
  return true;
}
