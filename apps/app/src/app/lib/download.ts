function triggerDownload(filename: string, blob: Blob): void {
  if (typeof window === "undefined") return;
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function downloadTextAsFile(filename: string, content: string, mimeType: string) {
  triggerDownload(filename, new Blob([content], { type: mimeType }));
}

export function downloadBinaryAsFile(
  filename: string,
  data: ArrayBuffer | Uint8Array,
  mimeType = "application/octet-stream",
) {
  const body = data instanceof Uint8Array
    ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    : data;
  triggerDownload(filename, new Blob([body], { type: mimeType }));
}
