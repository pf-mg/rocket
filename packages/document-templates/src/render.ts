import { validateTemplateData } from "./data.js";
import { escapeHtml, renderMarkdown } from "./markdown.js";
import { mimeTypeForTemplatePath, normalizeTemplateRelativePath } from "./paths.js";
import { sanitizeTemplateHtml } from "./sanitize.js";
import type {
  TemplateAsset,
  TemplateManifest,
  TemplateRenderInput,
  TemplateRenderResult,
  TemplateSlot,
  TemplateValidationIssue,
} from "./types.js";

type ExpressionNode = { type: "expression"; key: string; raw: boolean; inTag: boolean };
type EachNode = { type: "each"; key: string; children: TemplateNode[] };
type IfNode = { type: "if"; key: string; children: TemplateNode[] };
type TextNode = { type: "text"; value: string };
type TemplateNode = TextNode | ExpressionNode | EachNode | IfNode;

type Frame = {
  value: unknown;
  schema: TemplateSlot | null;
  index?: number;
};

const TOKEN_PATTERN = /\{\{\{([\s\S]*?)\}\}\}|\{\{([\s\S]*?)\}\}/g;

/** Track whether the parser is between "<" and ">" so slot markers never
 * land inside an attribute such as <img src="{{logo}}">. */
type TagState = { insideTag: boolean; quote: string | null };

function advanceTagState(state: TagState, text: string): TagState {
  let insideTag = state.insideTag;
  let quote = state.quote;
  for (const char of text) {
    if (insideTag) {
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") {
        insideTag = false;
        quote = null;
      }
    } else if (char === "<") {
      insideTag = true;
    }
  }
  return { insideTag, quote };
}

function parseTemplate(layout: string): TemplateNode[] {
  const root: TemplateNode[] = [];
  const stack: Array<{ block: EachNode | IfNode; parent: TemplateNode[] }> = [];
  let current = root;
  let lastIndex = 0;
  let tagState: TagState = { insideTag: false, quote: null };

  for (const match of layout.matchAll(TOKEN_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      const text = layout.slice(lastIndex, index);
      tagState = advanceTagState(tagState, text);
      current.push({ type: "text", value: text });
    }
    lastIndex = index + match[0].length;

    const triple = match[1] !== undefined;
    const body = (match[1] ?? match[2] ?? "").trim();
    if (!body) {
      current.push({ type: "expression", key: "", raw: triple, inTag: tagState.insideTag });
      continue;
    }

    const each = /^#each\s+(.+)$/.exec(body);
    if (each) {
      const block: EachNode = { type: "each", key: each[1]!.trim(), children: [] };
      current.push(block);
      stack.push({ block, parent: current });
      current = block.children;
      continue;
    }

    const condition = /^#if\s+(.+)$/.exec(body);
    if (condition) {
      const block: IfNode = { type: "if", key: condition[1]!.trim(), children: [] };
      current.push(block);
      stack.push({ block, parent: current });
      current = block.children;
      continue;
    }

    if (body === "/each" || body === "/if") {
      const entry = stack.pop();
      if (!entry) throw new Error(`Unexpected closing tag {{${body}}}`);
      const expected = body === "/each" ? "each" : "if";
      if (entry.block.type !== expected) throw new Error(`Mismatched closing tag {{${body}}}`);
      current = entry.parent;
      continue;
    }

    current.push({ type: "expression", key: body, raw: triple, inTag: tagState.insideTag });
  }

  if (stack.length > 0) throw new Error("Unclosed template block");
  if (lastIndex < layout.length) {
    const text = layout.slice(lastIndex);
    advanceTagState(tagState, text);
    current.push({ type: "text", value: text });
  }
  return root;
}

function schemaForChild(schema: TemplateSlot | null, key: string): TemplateSlot | null {
  if (!schema) return null;
  if (schema.type === "object") return schema.fields?.[key] ?? null;
  return null;
}

function resolvePath(key: string, frames: Frame[]): { value: unknown; schema: TemplateSlot | null } {
  const trimmed = key.trim();
  if (!trimmed) return { value: "", schema: null };
  if (trimmed === "this") {
    const frame = frames[frames.length - 1];
    return { value: frame?.value, schema: frame?.schema ?? null };
  }
  if (trimmed === "@index") {
    return { value: frames[frames.length - 1]?.index, schema: null };
  }

  const parts = trimmed.split(".").filter(Boolean);
  for (let frameIndex = frames.length - 1; frameIndex >= 0; frameIndex -= 1) {
    const frame = frames[frameIndex]!;
    let value = frame.value;
    let schema = frame.schema;
    let matched = true;
    for (const part of parts) {
      if (Array.isArray(value) && /^\d+$/.test(part)) {
        value = value[Number(part)];
        schema = null;
        continue;
      }
      if (typeof value !== "object" || value === null || !(part in (value as Record<string, unknown>))) {
        matched = false;
        break;
      }
      value = (value as Record<string, unknown>)[part];
      schema = schemaForChild(schema, part);
    }
    if (matched) return { value, schema };
  }
  return { value: undefined, schema: null };
}

function isTruthy(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === "" || value === 0) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as Record<string, unknown>).length > 0;
  return true;
}

function base64FromBytes(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function dataUriForAsset(path: string, asset: TemplateAsset): string {
  const mime = asset.mime || mimeTypeForTemplatePath(path);
  if (typeof asset.data === "string" && asset.data.startsWith("data:")) return asset.data;
  const bytes = typeof asset.data === "string"
    ? new TextEncoder().encode(asset.data)
    : asset.data;
  const base64 = base64FromBytes(bytes);
  const normalizedMime = mime.replace(/;\s*charset=[^;]+/i, "").trim();
  const encodedMime = normalizedMime.startsWith("text/")
    || normalizedMime === "image/svg+xml"
    || normalizedMime === "application/json"
    || normalizedMime === "application/xml"
    ? `${normalizedMime};charset=utf-8`
    : normalizedMime;
  return `data:${encodedMime};base64,${base64}`;
}

function buildDataUris(assets: Record<string, TemplateAsset> | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const [path, asset] of Object.entries(assets ?? {})) {
    try {
      map.set(normalizeTemplateRelativePath(path), dataUriForAsset(path, asset));
    } catch {
      // Invalid asset keys are rejected by package validation; skip here.
    }
  }
  return map;
}

function isExternalUrl(value: string): boolean {
  return /^(?:https?:)?\/\//i.test(value) || /^(?:javascript|vbscript|file):/i.test(value);
}

function inlineCssUrls(
  css: string,
  dataUris: Map<string, string>,
  warnings: TemplateValidationIssue[],
  path?: string,
): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, _quote: string, rawUrl: string) => {
    const url = rawUrl.trim();
    if (url.startsWith("data:")) return match;
    if (isExternalUrl(url)) {
      warnings.push({
        severity: "warning",
        code: "external_css_url",
        message: `External CSS URL removed: ${url}`,
        ...(path ? { path } : {}),
      });
      return "none";
    }
    try {
      const normalized = normalizeTemplateRelativePath(url);
      const uri = dataUris.get(normalized);
      return uri ? `url("${uri}")` : "none";
    } catch {
      return "none";
    }
  });
}

function inlineHtmlAssetUrls(
  html: string,
  dataUris: Map<string, string>,
  warnings: TemplateValidationIssue[],
): string {
  return html.replace(/(\b(?:src|href)\s*=\s*)(["'])([^"']+)\2/gi, (match, prefix: string, quote: string, rawUrl: string) => {
    const url = rawUrl.trim();
    if (url.startsWith("data:") || url.startsWith("#")) return match;
    if (isExternalUrl(url)) {
      warnings.push({
        severity: "warning",
        code: "external_html_url",
        message: `External HTML URL removed: ${url}`,
      });
      return `${prefix}${quote}${quote}`;
    }
    try {
      const normalized = normalizeTemplateRelativePath(url);
      const uri = dataUris.get(normalized);
      return uri ? `${prefix}${quote}${uri}${quote}` : match;
    } catch {
      return match;
    }
  });
}

function ensureHtmlDocument(html: string, manifest: TemplateManifest): string {
  if (/<html[\s>]/i.test(html)) return html;
  const language = escapeHtml(manifest.language || "pt-BR");
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"></head><body>${html}</body></html>`;
}

function injectStyles(
  html: string,
  styles: Array<{ path: string; content: string }>,
  dataUris: Map<string, string>,
  warnings: TemplateValidationIssue[],
): string {
  let next = html;
  const pending: Array<{ path: string; content: string }> = [];

  for (const style of styles) {
    let normalized = style.path;
    try {
      normalized = normalizeTemplateRelativePath(style.path);
    } catch {
      continue;
    }
    const content = inlineCssUrls(style.content, dataUris, warnings, normalized);
    const escapedPath = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const linkPattern = new RegExp(
      `<link\\b[^>]*\\bhref\\s*=\\s*["'](?:[^"']*/)?${escapedPath}["'][^>]*>`,
      "i",
    );
    if (linkPattern.test(next)) {
      next = next.replace(linkPattern, `<style data-template-style="${escapeHtml(normalized)}">${content}</style>`);
    } else {
      pending.push({ path: normalized, content });
    }
  }

  next = next.replace(/<link\b[^>]*\brel\s*=\s*["']stylesheet["'][^>]*>/gi, "");
  if (pending.length > 0 || /<style\b/i.test(next) === false) {
    const extra = pending
      .map((style) => `<style data-template-style="${escapeHtml(style.path)}">${style.content}</style>`)
      .join("");
    if (extra) {
      if (/<\/head>/i.test(next)) next = next.replace(/<\/head>/i, `${extra}</head>`);
      else if (/<head\b[^>]*>/i.test(next)) next = next.replace(/<head\b[^>]*>/i, (head) => `${head}${extra}`);
      else next = next.replace(/<html\b[^>]*>/i, (htmlTag) => `${htmlTag}<head>${extra}</head>`);
    }
  }
  return next;
}

function renderTable(value: unknown): string {
  const record = typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
  const rowsValue = record && Array.isArray(record.rows) ? record.rows : Array.isArray(value) ? value : null;
  if (!rowsValue || rowsValue.length === 0) return "";

  let columns = record && Array.isArray(record.columns)
    ? record.columns.map((entry) => String(entry))
    : null;
  if (!columns) {
    const first = rowsValue[0];
    columns = Array.isArray(first)
      ? first.map((_entry, index) => `Coluna ${index + 1}`)
      : typeof first === "object" && first !== null
        ? Object.keys(first as Record<string, unknown>)
        : [];
  }

  const rowHtml = rowsValue.map((row) => {
    const cells = Array.isArray(row)
      ? row.map((cell) => String(cell ?? ""))
      : columns!.map((column) => String((row as Record<string, unknown>)[column] ?? ""));
    return `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`;
  }).join("");

  return [
    '<table class="ow-table">',
    columns && columns.length
      ? `<thead><tr>${columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("")}</tr></thead>`
      : "",
    `<tbody>${rowHtml}</tbody>`,
    "</table>",
  ].join("");
}

function renderSlotValue(
  value: unknown,
  schema: TemplateSlot | null,
  dataUris: Map<string, string>,
): string {
  if (schema?.type === "markdown") return renderMarkdown(String(value ?? ""));
  if (schema?.type === "table") return renderTable(value);
  if (schema?.type === "image") {
    const text = String(value ?? "");
    if (!text) return "";
    try {
      const normalized = normalizeTemplateRelativePath(text);
      return dataUris.get(normalized) ?? text;
    } catch {
      return text;
    }
  }
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function pageStyle(manifest: TemplateManifest): string {
  if (manifest.kind === "presentation" && manifest.slide) {
    const width = manifest.slide.width;
    const height = manifest.slide.height;
    return [
      `@page { size: ${width}px ${height}px; margin: 0; }`,
      `:root { --ow-slide-width: ${width}px; --ow-slide-height: ${height}px; }`,
    ].join("\n");
  }
  const page = manifest.page;
  if (!page) return "";
  const size = page.size === "custom"
    ? `${page.width ?? "210mm"} ${page.height ?? "297mm"}`
    : `${page.size} ${page.orientation}`;
  const margin = typeof page.margin === "string"
    ? page.margin
    : `${page.margin.top} ${page.margin.right} ${page.margin.bottom} ${page.margin.left}`;
  return `@page { size: ${size}; margin: ${margin}; }`;
}

const SLOT_HIGHLIGHT_STYLE = [
  ".ow-field { outline: 1.5px dashed #2563eb; outline-offset: 2px; border-radius: 4px; background: rgba(37,99,235,.09); position: relative; cursor: help; }",
  ".ow-field-block { display: block; }",
  ".ow-field:hover { background: rgba(37,99,235,.16); }",
  ".ow-field::after { content: attr(data-ow-label); position: absolute; left: 0; bottom: calc(100% + 4px); z-index: 9999; white-space: nowrap; background: #1e3a8a; color: #fff; font: 600 10px/1.4 ui-sans-serif, system-ui, sans-serif; padding: 3px 6px; border-radius: 4px; opacity: 0; pointer-events: none; transition: opacity .12s; }",
  ".ow-field:hover::after { opacity: 1; }",
].join("\n");

function highlightSlotValue(html: string, node: ExpressionNode, schema: TemplateSlot | null): string {
  if (!schema || !node.key.trim()) return html;
  const label = schema.label?.trim() || node.key;
  const block = schema.type === "markdown" || schema.type === "html" || schema.type === "table" || schema.type === "list";
  const tag = block ? "div" : "span";
  const className = block ? "ow-field ow-field-block" : "ow-field";
  return `<${tag} class="${className}" data-ow-slot="${escapeHtml(node.key)}" data-ow-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${html}</${tag}>`;
}

function renderNodes(
  nodes: TemplateNode[],
  frames: Frame[],
  dataUris: Map<string, string>,
  warnings: TemplateValidationIssue[],
  highlightSlots: boolean,
): string {
  const output: string[] = [];
  for (const node of nodes) {
    if (node.type === "text") {
      output.push(node.value);
      continue;
    }
    if (node.type === "expression") {
      const resolved = resolvePath(node.key, frames);
      const rendered = renderSlotValue(resolved.value, resolved.schema, dataUris);
      const html = node.raw || resolved.schema?.type === "html" ? rendered : escapeHtml(rendered);
      output.push(highlightSlots && !node.inTag ? highlightSlotValue(html, node, resolved.schema) : html);
      continue;
    }
    if (node.type === "if") {
      const resolved = resolvePath(node.key, frames);
      if (isTruthy(resolved.value)) {
        output.push(renderNodes(node.children, frames, dataUris, warnings, highlightSlots));
      }
      continue;
    }
    if (node.type === "each") {
      const resolved = resolvePath(node.key, frames);
      if (Array.isArray(resolved.value)) {
        const itemSchema = resolved.schema?.type === "list" ? resolved.schema.item ?? null : null;
        resolved.value.forEach((item, index) => {
          output.push(renderNodes(node.children, [...frames, { value: item, schema: itemSchema, index }], dataUris, warnings, highlightSlots));
        });
      } else if (resolved.value !== undefined && resolved.value !== null && !Array.isArray(resolved.value)) {
        warnings.push({
          severity: "warning",
          code: "invalid_each",
          message: `${node.key} is not an array; the each block was skipped`,
          slot: node.key,
        });
      }
    }
  }
  return output.join("");
}

function countPages(html: string): number {
  const pages = html.match(/\bclass\s*=\s*["'][^"']*\bow-page\b/gi)?.length ?? 0;
  const slides = html.match(/\bclass\s*=\s*["'][^"']*\bow-slide\b/gi)?.length ?? 0;
  return pages + slides;
}

/**
 * Renders a template package to a sanitized, self-contained HTML document.
 * The function is deterministic and never evaluates templates as JavaScript.
 */
export function renderTemplate(input: TemplateRenderInput): TemplateRenderResult {
  const warnings = validateTemplateData(input.manifest, input.data);
  const dataUris = buildDataUris(input.assets);
  const rootSchema: TemplateSlot = { type: "object", fields: input.manifest.slots };
  const frames: Frame[] = [{ value: input.data, schema: rootSchema }];
  const nodes = parseTemplate(input.layout);

  let html = renderNodes(nodes, frames, dataUris, warnings, input.highlightSlots === true);
  html = ensureHtmlDocument(html, input.manifest);
  const baseStyle = pageStyle(input.manifest);
  const styles = [
    ...(baseStyle ? [{ path: "__openwork_page.css", content: baseStyle }] : []),
    ...(input.highlightSlots ? [{ path: "__openwork_highlight.css", content: SLOT_HIGHLIGHT_STYLE }] : []),
    ...(input.styles ?? []),
  ];
  html = injectStyles(html, styles, dataUris, warnings);
  html = inlineHtmlAssetUrls(html, dataUris, warnings);
  html = sanitizeTemplateHtml(html);

  return {
    html,
    pages: countPages(html),
    warnings,
  };
}
