export type RichClipboardPayload = {
  html: string;
  text: string;
};

/**
 * Writes formatted HTML and plain text in the same clipboard entry. Rich
 * editors (Word, Google Docs) pick the HTML, while plain text editors fall
 * back to the raw text. Browsers without ClipboardItem get the text only.
 */
export async function writeRichClipboard(payload: RichClipboardPayload): Promise<boolean> {
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;

  if (
    typeof ClipboardItem !== "undefined"
    && typeof clipboard?.write === "function"
    && payload.html.trim()
  ) {
    try {
      await clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([payload.html], { type: "text/html" }),
          "text/plain": new Blob([payload.text], { type: "text/plain" }),
        }),
      ]);
      return true;
    } catch {
      // Fall back to text when the rich payload is rejected.
    }
  }

  if (typeof clipboard?.writeText !== "function") return false;

  try {
    await clipboard.writeText(payload.text);
    return true;
  } catch {
    return false;
  }
}
