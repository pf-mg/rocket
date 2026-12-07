import { parseDocument } from "htmlparser2";
import { DomUtils } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";

const ALLOWED_TAGS = new Set([
  "html", "head", "body", "title", "style", "meta",
  "main", "section", "article", "header", "footer", "nav", "aside",
  "div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6",
  "ul", "ol", "li", "dl", "dt", "dd",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col",
  "blockquote", "pre", "code", "strong", "b", "em", "i", "u", "s", "del", "mark", "small", "sub", "sup",
  "br", "hr", "figure", "figcaption", "img",
  "a",
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask",
]);

const DROP_TAGS = new Set([
  "script", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "option",
  "base", "link", "applet", "frame", "frameset", "template", "noscript",
]);

const ALLOWED_ATTRS = new Set([
  "class", "id", "style", "title", "lang", "dir", "role",
  "src", "alt", "width", "height", "href",
  "colspan", "rowspan", "scope", "headers",
  "start", "reversed", "type",
  "viewbox", "xmlns", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "d", "points", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
  "transform", "opacity", "fill-rule", "clip-rule", "fill-opacity", "stroke-opacity",
  "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform",
  "preserveaspectratio", "focusable", "aria-hidden",
]);

function isAllowedAttribute(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith("on")) return false;
  if (lower.startsWith("data-") || lower.startsWith("aria-")) return true;
  return ALLOWED_ATTRS.has(lower);
}

function sanitizeUrl(value: string): string | null {
  const url = value.trim();
  if (!url) return null;
  if (url.startsWith("#")) return url;
  if (url.startsWith("data:image/") || url.startsWith("data:font/")) return url;
  if (url.startsWith("data:")) return null;
  if (url.startsWith("//") || url.startsWith("/")) return null;
  if (/^(?:javascript|vbscript|file):/i.test(url)) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return null;
  if (url.includes("\\") || url.split("/").includes("..")) return null;
  return url;
}

/** Removes CSS constructs that can escape the static template model. */
export function sanitizeCss(input: string): string {
  return String(input ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@import[^;]+;?/gi, "")
    .replace(/expression\s*\(/gi, "(")
    .replace(/behavior\s*:[^;]+;?/gi, "")
    .replace(/-moz-binding\s*:[^;]+;?/gi, "")
    .replace(/javascript\s*:/gi, "")
    .replace(/vbscript\s*:/gi, "")
    .replace(/<\/style/gi, "&lt;/style")
    .replace(/url\(\s*(['"]?)(?:https?:)?\/\/[^)]*\)/gi, "none")
    .replace(/url\(\s*(['"]?)(?:javascript|vbscript|file):[^)]*\)/gi, "none");
}

function sanitizeAttributes(element: Element): void {
  const attrs: Record<string, string> = {};
  for (const [name, value] of Object.entries(element.attribs)) {
    const lower = name.toLowerCase();
    if (!isAllowedAttribute(lower)) continue;
    if (lower === "src" || lower === "href") {
      const safe = sanitizeUrl(value);
      if (!safe) continue;
      attrs[name] = safe;
      continue;
    }
    if (lower === "style") {
      attrs[name] = sanitizeCss(value);
      continue;
    }
    if (lower === "meta" || lower === "http-equiv" || lower === "content") continue;
    attrs[name] = value;
  }
  element.attribs = attrs;
}

function sanitizeNode(node: ChildNode): ChildNode[] {
  if (DomUtils.isText(node)) return [node];
  if (DomUtils.isComment(node)) return [];
  if (DomUtils.isCDATA(node)) return [];
  if (!DomUtils.isTag(node)) return [node];

  const tag = node.name.toLowerCase();
  if (DROP_TAGS.has(tag)) return [];
  if (tag === "meta") {
    // Keep only a charset declaration; never let a template inject a CSP or
    // refresh through http-equiv.
    const charset = node.attribs?.charset;
    if (!charset) return [];
    node.attribs = { charset };
    return [node];
  }
  if (!ALLOWED_TAGS.has(tag)) {
    // Unwrap unknown safe tags so text inside a <label> or similar survives.
    return node.children.flatMap((child) => sanitizeNode(child));
  }

  sanitizeAttributes(node);
  node.children = node.children.flatMap((child) => sanitizeNode(child));
  return [node];
}

function sanitizeStyleBlocks(html: string): string {
  return html.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_match, attrs: string, css: string) => {
    return `<style${attrs}>${sanitizeCss(css)}</style>`;
  });
}

/**
 * Sanitizes a rendered template document. The output remains valid HTML and
 * keeps the visual structure, but removes scripts, event handlers, forms,
 * external URLs, and CSS escape hatches.
 */
export function sanitizeTemplateHtml(html: string): string {
  const document = parseDocument(String(html ?? ""), {
    decodeEntities: true,
    lowerCaseAttributeNames: false,
    lowerCaseTags: false,
    recognizeSelfClosing: true,
  });
  document.children = document.children.flatMap((child) => sanitizeNode(child));
  const serialized = DomUtils.getOuterHTML(document, { decodeEntities: true, encodeEntities: "utf8" });
  return sanitizeStyleBlocks(serialized);
}


