import { downloadTextAsFile } from "./download";
import { saveFile, writeTextFile } from "./desktop";
import { isElectronRuntime } from "./runtime-env";

export type SaveTextFileInput = {
  filename: string;
  content: string;
  mimeType: string;
  title?: string;
  filters?: { name: string; extensions: string[] }[];
};

/**
 * Ask the user where to save a text artifact in the desktop app, and fall back
 * to the browser download flow on the web build.
 *
 * Returns false when the save dialog is cancelled.
 */
export async function saveTextFile(input: SaveTextFileInput): Promise<boolean> {
  if (!isElectronRuntime()) {
    downloadTextAsFile(input.filename, input.content, input.mimeType);
    return true;
  }

  const path = await saveFile({
    title: input.title,
    defaultPath: input.filename,
    filters: input.filters,
  });

  if (!path) {
    return false;
  }

  const result = await writeTextFile({ path, content: input.content });
  if (!result.ok) {
    throw new Error(result.stderr || result.stdout || "Could not write the file.");
  }

  return true;
}
