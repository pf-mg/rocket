import { renderAsync } from "docx-preview";

import { officeFontFaces, replaceSymbolCharacters } from "./document-fonts";
import { runOfficeFrame, sendToApp } from "./frame-runtime";

const style = document.createElement("style");
style.textContent = officeFontFaces();
document.head.append(style);

let content: HTMLElement | null = null;
let scroller: HTMLElement | null = null;
let requestedZoom: number | null = null;

function replaceSymbols(node: Node) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.nodeValue ?? "";
    const replaced = replaceSymbolCharacters(text);
    if (replaced !== text) walker.currentNode.nodeValue = replaced;
  }
}

function applyZoom() {
  if (!content || !scroller) return;
  content.style.zoom = "1";
  let pageWidth = 0;
  for (const page of content.querySelectorAll<HTMLElement>("section.docx")) pageWidth = Math.max(pageWidth, page.offsetWidth);
  const fit = pageWidth > 0 ? Math.min(1, (scroller.clientWidth - 24) / pageWidth) : 1;
  const scale = requestedZoom ?? Math.max(0.1, fit);
  content.style.zoom = String(scale);
  sendToApp({ type: "scale", scale });
}

runOfficeFrame({
  async open(data, root, scroll) {
    const styles = document.createElement("div");
    root.before(styles);
    await renderAsync(data, root, styles, {
      // An altChunk embeds a whole HTML page in the document.
      renderAltChunks: false,
      renderComments: false,
      renderChanges: false,
      ignoreLastRenderedPageBreak: false,
    });
    // List markers live in the generated stylesheet, inserted symbols in the text.
    replaceSymbols(styles);
    replaceSymbols(root);
    style.textContent += `
      .docx-wrapper{background:transparent!important;padding:12px!important;width:max-content;min-width:100%;box-sizing:border-box}
      .docx-wrapper>section.docx{margin-bottom:12px!important;box-shadow:0 1px 4px rgb(0 0 0 / .3)!important}
    `;
    content = root;
    scroller = scroll;
    applyZoom();
    let width = scroll.clientWidth;
    new ResizeObserver(() => {
      if (scroll.clientWidth === width) return;
      width = scroll.clientWidth;
      if (requestedZoom === null) applyZoom();
    }).observe(scroll);
  },
  zoom(zoom) {
    requestedZoom = zoom;
    applyZoom();
  },
});
