import type { UIMessage } from "ai";

import { t } from "@/i18n";
import { saveTextFile } from "@/app/lib/save-text-file";
import { renderMarkdownHtml } from "@/components/markdown/markdown-primitive";

const EXPORT_STYLES = `
:root { color-scheme: light; }
body {
  margin: 0;
  background: #ffffff;
  color: #18181b;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 15px;
  line-height: 1.65;
}
.openwork-export {
  max-width: 860px;
  margin: 0 auto;
  padding: 32px 28px 56px;
}
.openwork-export .markdown-content { max-width: none; }
.openwork-export .markdown-content + .markdown-content { margin-top: 20px; }
.openwork-export h1, .openwork-export h2, .openwork-export h3, .openwork-export h4 {
  line-height: 1.25;
  margin: 1.4em 0 0.6em;
}
.openwork-export p { margin: 0.8em 0; }
.openwork-export ul, .openwork-export ol { margin: 0.8em 0; padding-inline-start: 1.5em; }
.openwork-export blockquote {
  margin: 1em 0;
  padding: 0.4em 1em;
  border-inline-start: 3px solid #d4d4d8;
  color: #52525b;
}
.openwork-export pre {
  margin: 1em 0;
  padding: 14px 16px;
  overflow-x: auto;
  border: 1px solid #e4e4e7;
  border-radius: 10px;
  background: #f4f4f5;
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.openwork-export code { font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace; }
.openwork-export :not(pre) > code {
  padding: 0.12em 0.35em;
  border-radius: 5px;
  background: #f4f4f5;
}
.openwork-export table { width: 100%; margin: 1em 0; border-collapse: collapse; }
.openwork-export th, .openwork-export td {
  padding: 6px 9px;
  border: 1px solid #d4d4d8;
  text-align: start;
  vertical-align: top;
}
.openwork-export th { background: #f4f4f5; font-weight: 600; }
.openwork-export img, .openwork-export svg { max-width: 100%; height: auto; }
.openwork-export a { color: #4338ca; text-decoration: none; }
.openwork-export hr { margin: 1.6em 0; border: 0; border-top: 1px solid #e4e4e7; }
.openwork-export [data-openwork-mermaid] {
  margin: 1em 0;
  border: 1px solid #e4e4e7;
  border-radius: 10px;
  overflow: hidden;
}
.openwork-export [data-openwork-mermaid] > div:first-child { display: none; }
.openwork-export [data-openwork-mermaid-rendered] { padding: 14px; }
.openwork-export [data-openwork-mermaid-source] { margin: 0; border: 0; border-radius: 0; }
@media print {
  @page { margin: 16mm; }
  body { font-size: 11.5pt; }
  .openwork-export { max-width: none; padding: 0; }
  a { color: inherit; }
  .openwork-export pre { white-space: pre-wrap; }
}
`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function exportSlug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    || "rocket-resposta";
}

export function messageMarkdown(messages: UIMessage[]): string {
  return messages
    .filter((message) => message.role === "assistant")
    .map((message) =>
      message.parts
        .map((part) => (part.type === "text" ? part.text : ""))
        .filter((text) => typeof text === "string" && text.trim())
        .join("\n\n"),
    )
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

export function exportTitleForMessages(messages: UIMessage[]): string {
  const markdown = messageMarkdown(messages);
  const firstLine = markdown.split("\n").find((line) => line.trim());
  if (!firstLine) return t("chat.export_default_title");

  return firstLine.replace(/^#{1,6}\s+/, "").trim().slice(0, 90) || t("chat.export_default_title");
}

function inlineDocumentCss(): string {
  if (typeof document === "undefined") return "";

  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) {
        chunks.push(rule.cssText);
      }
    } catch {
      // Cross-origin stylesheets cannot be inspected; the base export styles
      // below still keep the document readable.
    }
  }

  return chunks.join("\n");
}

function unwrapImagePreviewButtons(root: ParentNode): void {
  for (const button of Array.from(root.querySelectorAll("button[data-openwork-image-preview]"))) {
    button.replaceWith(...Array.from(button.childNodes));
  }
}

function normalizeMermaidBlock(block: Element): void {
  const rendered = block.querySelector("[data-openwork-mermaid-rendered]");
  const source = block.querySelector("[data-openwork-mermaid-source]");
  const svg = rendered?.querySelector("svg");

  block.querySelector("[data-openwork-mermaid-export]")?.remove();
  block.querySelector("[data-openwork-mermaid-status]")?.remove();
  for (const button of Array.from(block.querySelectorAll("[data-openwork-mermaid-view]"))) {
    button.remove();
  }

  if (svg && rendered instanceof HTMLElement) {
    rendered.removeAttribute("hidden");
    source?.remove();
    return;
  }

  rendered?.remove();
}

function normalizeExportNode(node: HTMLElement): HTMLElement {
  const clone = node.cloneNode(true) as HTMLElement;

  unwrapImagePreviewButtons(clone);
  for (const block of Array.from(clone.querySelectorAll("[data-openwork-mermaid]"))) {
    normalizeMermaidBlock(block);
  }
  for (const toolbar of Array.from(clone.querySelectorAll("[data-openwork-table-toolbar]"))) {
    toolbar.remove();
  }
  for (const control of Array.from(clone.querySelectorAll(
    "[data-openwork-code-copy], [data-openwork-code-wrap], [data-openwork-code-save], [data-openwork-link-chevron]",
  ))) {
    control.remove();
  }
  for (const code of Array.from(clone.querySelectorAll("[data-openwork-inline-code-path]"))) {
    code.removeAttribute("data-openwork-inline-code-path");
    code.removeAttribute("role");
    code.removeAttribute("tabindex");
    code.removeAttribute("aria-label");
  }
  for (const link of Array.from(clone.querySelectorAll("a[data-openwork-link-href]"))) {
    link.removeAttribute("data-openwork-link-href");
  }

  return clone;
}

async function inlineBlobImages(root: HTMLElement): Promise<void> {
  for (const image of Array.from(root.querySelectorAll("img"))) {
    const src = image.getAttribute("src");
    if (!src?.startsWith("blob:")) continue;

    try {
      const response = await fetch(src);
      const blob = await response.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(reader.error ?? new Error("Could not read image."));
        reader.readAsDataURL(blob);
      });
      if (dataUrl) image.setAttribute("src", dataUrl);
    } catch {
      // A missing optimistic preview should not break the export.
    }
  }
}

function collectProseNodes(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(".markdown-content"));
}

export type MessageExportInput = {
  messages: UIMessage[];
  container?: HTMLElement | null;
};

export async function buildMessageExportHtml(input: MessageExportInput): Promise<string> {
  const markdown = messageMarkdown(input.messages);
  const nodes = collectProseNodes(input.container ?? null);
  const bodyRoot = document.createElement("div");

  if (nodes.length > 0) {
    bodyRoot.innerHTML = nodes.map((node) => normalizeExportNode(node).outerHTML).join("\n");
  } else if (markdown) {
    bodyRoot.innerHTML = renderMarkdownHtml(markdown);
  }

  await inlineBlobImages(bodyRoot);

  const title = exportTitleForMessages(input.messages);
  const base = typeof document !== "undefined" ? document.baseURI : "";
  const css = [inlineDocumentCss(), EXPORT_STYLES].filter(Boolean).join("\n");

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="generator" content="Rocket">
  ${base ? `<base href="${escapeHtml(base)}">` : ""}
  <title>${escapeHtml(title)}</title>
  <style>${css}</style>
</head>
<body>
  <article class="openwork-export">${bodyRoot.innerHTML}</article>
</body>
</html>`;
}

export async function saveMessageMarkdown(messages: UIMessage[]): Promise<boolean> {
  const markdown = messageMarkdown(messages);
  if (!markdown) return false;

  return saveTextFile({
    filename: `${exportSlug(exportTitleForMessages(messages))}.md`,
    content: `${markdown}\n`,
    mimeType: "text/markdown;charset=utf-8",
    title: t("chat.export_markdown"),
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
}

export async function saveMessageHtml(input: MessageExportInput): Promise<boolean> {
  const html = await buildMessageExportHtml(input);
  if (!messageMarkdown(input.messages)) return false;

  return saveTextFile({
    filename: `${exportSlug(exportTitleForMessages(input.messages))}.html`,
    content: html,
    mimeType: "text/html;charset=utf-8",
    title: t("chat.export_html"),
    filters: [{ name: "HTML", extensions: ["html"] }],
  });
}

export async function printMessageHtml(input: MessageExportInput): Promise<void> {
  if (typeof document === "undefined") return;

  const html = await buildMessageExportHtml(input);
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1024px;height:768px;border:0;opacity:0;pointer-events:none;";

  document.body.appendChild(frame);
  const frameDocument = frame.contentDocument;
  if (!frameDocument) {
    frame.remove();
    throw new Error("Could not prepare the print view.");
  }

  frameDocument.open();
  frameDocument.write(html);
  frameDocument.close();

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    frame.addEventListener("load", finish, { once: true });
    window.setTimeout(finish, 900);
  });

  const printWindow = frame.contentWindow;
  if (!printWindow) {
    frame.remove();
    throw new Error("Could not prepare the print view.");
  }

  await new Promise<void>((resolve) => window.setTimeout(resolve, 150));
  printWindow.focus();
  const cleanup = () => window.setTimeout(() => frame.remove(), 1000);
  printWindow.addEventListener("afterprint", cleanup, { once: true });
  printWindow.print();
  window.setTimeout(() => frame.remove(), 120_000);
}
