import DOMPurify from "dompurify";
import { useEffect, useSyncExternalStore, type RefObject } from "react";
import type { MermaidConfig } from "mermaid";

import { t } from "@/i18n";
import {
  getResolvedThemeMode,
  subscribeToTheme,
  type ResolvedThemeMode,
} from "@/app/theme";

export type DiagramKind = "mermaid" | "graphviz";

export const MERMAID_LIMITS = {
  maxSourceBytes: 50_000,
  maxNodes: 250,
  maxEdges: 400,
  maxStatements: 400,
  maxLines: 800,
  renderTimeoutMs: 5_000,
};

export const GRAPHVIZ_LIMITS = {
  maxSourceBytes: 80_000,
  maxNodes: 400,
  maxEdges: 800,
  maxLines: 2_000,
  renderTimeoutMs: 10_000,
};

export type DiagramGuardResult =
  | { ok: true }
  | { ok: false; reason: "size" | "complexity" | "unsafe"; message: string };

export type MermaidGuardResult = DiagramGuardResult;
export type GraphvizGuardResult = DiagramGuardResult;

export type MermaidRuntime = {
  initialize: (config: MermaidConfig) => void;
  render: (id: string, source: string) => Promise<{ svg: string }>;
};

export type MermaidRuntimeLoader = () => Promise<MermaidRuntime>;

export type GraphvizRenderOptions = {
  format?: string;
  engine?: string;
  graphAttributes?: Record<string, string>;
  nodeAttributes?: Record<string, string>;
  edgeAttributes?: Record<string, string>;
};

export type GraphvizRenderOutcome = {
  status: "success" | "failure";
  output?: string;
  errors?: unknown;
};

export type GraphvizRuntime = {
  render: (source: string, options?: GraphvizRenderOptions) => GraphvizRenderOutcome;
};

export type GraphvizRuntimeLoader = () => Promise<GraphvizRuntime>;

export type DiagramRenderResult =
  | { status: "rendered"; svg: string }
  | { status: "source"; reason: "size" | "complexity" | "unsafe" | "invalid" | "timeout" | "unavailable" };

export type MermaidRenderResult = DiagramRenderResult;
export type GraphvizRenderResult = DiagramRenderResult;

export type DiagramArtifactSaveInput = {
  kind: DiagramKind;
  source: string;
  svg: string;
  png: Blob;
  index: number;
};

export type DiagramArtifactSaveHandler = (
  input: DiagramArtifactSaveInput,
) => Promise<{ path: string; name: string } | null>;

export type MermaidArtifactSaveInput = DiagramArtifactSaveInput;
export type MermaidArtifactSaveHandler = DiagramArtifactSaveHandler;

const MERMAID_ARROW_PATTERN = /(?:--!?>|---|-.->|==>|~~~|<--!?>|<==>)/g;
const MERMAID_NODE_DECLARATION_PATTERN = /\b([A-Za-z_][\w-]{0,63})\s*(?=\[|\(\(|\(\[|\{|>)/g;
const MERMAID_PARTICIPANT_PATTERN = /^\s*(?:participant|actor|class|entity|state)\s+([A-Za-z_][\w-]{0,63})\b/gm;
const GRAPHVIZ_EDGE_PATTERN = /(?:->|--)/g;
const GRAPHVIZ_NODE_DECLARATION_PATTERN = /(?:[A-Za-z_\u0080-\uFFFF][\w\u0080-\uFFFF]*|"(?:[^"\\]|\\.)*")\s*\[/g;
const GRAPHVIZ_KEYWORDS = new Set(["graph", "digraph", "subgraph", "strict", "node", "edge"]);
const DIAGRAM_URL_ATTRIBUTES = new Set([
  "clip-path",
  "cursor",
  "fill",
  "filter",
  "marker-end",
  "marker-mid",
  "marker-start",
  "mask",
  "stroke",
]);
const DIAGRAM_REDIRECT_ATTRIBUTES = new Set(["href", "src", "xlink:href"]);
const DIAGRAM_FORBIDDEN_ELEMENTS = "a,foreignObject,image,iframe,object,embed,script,use";
const DIAGRAM_PNG_EXPORT_SCALE = 2;
const DIAGRAM_PNG_MAX_DIMENSION = 4_096;
const DIAGRAM_FEEDBACK_DELAY_MS = 2_000;
const DIAGRAM_DARK_BACKGROUND = "#111827";
const DIAGRAM_LIGHT_BACKGROUND = "#ffffff";
const DIAGRAM_DARK_FOREGROUND = "#e5e7eb";
const diagramSvgByElement = new WeakMap<HTMLElement, string>();
const diagramFeedbackTimers = new WeakMap<HTMLElement, number>();

let mermaidRuntimePromise: Promise<MermaidRuntime> | null = null;
let graphvizRuntimePromise: Promise<GraphvizRuntime> | null = null;
let diagramRenderQueue: Promise<void> = Promise.resolve();
let diagramRenderId = 0;

export function normalizeCssEscapes(value: string) {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\(?:\r\n|[\n\r\f])/g, "")
    .replace(
      /\\([0-9a-fA-F]{1,6})[ \t\r\n\f]?|\\([^\n\r\f])/g,
      (_match: string, hex: string | undefined, escaped: string | undefined) => {
        if (!hex) return escaped ?? "";
        const codePoint = Number.parseInt(hex, 16);
        if (codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
          return "\uFFFD";
        }
        return String.fromCodePoint(codePoint);
      },
    );
}

function hasUnsafeMermaidSource(source: string) {
  const normalized = normalizeCssEscapes(source);
  if (/%%\s*\{\s*(?:init|config)\s*:/i.test(normalized)) return true;
  if (/(?:^|[;\n\r])\s*click(?:\s|$)/i.test(normalized)) return true;

  const frontmatter = /^\s*---[^\S\r\n]*(?:\r?\n)([\s\S]*?)(?:\r?\n)---/.exec(normalized);
  if (frontmatter?.[1] && /(?:^|\n)\s*config\s*:/i.test(frontmatter[1])) return true;

  return /(?:javascript|data|blob|file|https?|wss?|ftp)\s*:|\/\/|@import\b|\burl\s*\(|\b(?:href|src|xlink:href)\s*=/i
    .test(normalized);
}

/**
 * Graphviz can load external resources through node/edge attributes and through
 * HTML-like labels. The offline renderer only accepts graphs that cannot reach
 * the network or the filesystem.
 */
function hasUnsafeGraphvizSource(source: string) {
  const normalized = normalizeCssEscapes(source);
  if (/(?:javascript|data|blob|file|https?|wss?|ftp)\s*:/i.test(normalized)) return true;
  if (/@import\b|\burl\s*\(/i.test(normalized)) return true;
  return /\b(?:image|shapefile|stylesheet|href|src|xlink:href)\s*=/i.test(normalized);
}

function countMermaidStatements(source: string) {
  let count = 0;
  for (const statement of source.split(/[;\n]/)) {
    const trimmed = statement.trim();
    if (trimmed && !trimmed.startsWith("%%")) count += 1;
  }
  return count;
}

function estimateMermaidNodes(source: string) {
  const nodes = new Set<string>();

  for (const match of source.matchAll(MERMAID_NODE_DECLARATION_PATTERN)) {
    if (match[1]) nodes.add(match[1]);
  }

  for (const match of source.matchAll(MERMAID_PARTICIPANT_PATTERN)) {
    if (match[1]) nodes.add(match[1]);
  }

  for (const line of source.split("\n")) {
    if (!MERMAID_ARROW_PATTERN.test(line)) {
      MERMAID_ARROW_PATTERN.lastIndex = 0;
      continue;
    }
    MERMAID_ARROW_PATTERN.lastIndex = 0;
    const withoutLabels = line.replace(/\[[^\]\n]*\]|\([^\)\n]*\)|\{[^}\n]*\}/g, "");
    const segments = withoutLabels.split(MERMAID_ARROW_PATTERN);
    MERMAID_ARROW_PATTERN.lastIndex = 0;

    for (const segment of segments) {
      const identifiers = segment.match(/[A-Za-z_][\w-]{0,63}/g);
      const identifier = identifiers?.at(-1);
      if (identifier) nodes.add(identifier);
    }
  }

  return nodes.size;
}

function stripGraphvizComments(source: string) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:/])\/\/[^\n]*/g, "$1");
}

function estimateGraphvizNodes(source: string) {
  const cleaned = stripGraphvizComments(source);
  const nodes = new Set<string>();

  for (const match of cleaned.matchAll(GRAPHVIZ_NODE_DECLARATION_PATTERN)) {
    const identifier = match[0].replace(/\s*\[$/, "");
    if (identifier && !GRAPHVIZ_KEYWORDS.has(identifier.toLowerCase())) nodes.add(identifier);
  }

  for (const line of cleaned.split("\n")) {
    if (!/(?:->|--)/.test(line)) continue;
    const withoutAttributes = line.replace(/\[[^\]]*\]/g, "");
    for (const segment of withoutAttributes.split(/->|--/)) {
      const identifiers = segment.match(/[A-Za-z_\u0080-\uFFFF][\w\u0080-\uFFFF]*/g);
      const identifier = identifiers?.at(-1);
      if (identifier && !GRAPHVIZ_KEYWORDS.has(identifier.toLowerCase())) nodes.add(identifier);
    }
  }

  return nodes.size;
}

export function guardMermaidSource(source: string): MermaidGuardResult {
  if (source.length > MERMAID_LIMITS.maxSourceBytes) {
    return { ok: false, reason: "size", message: "Diagram source is too large to render safely." };
  }
  const sourceBytes = new TextEncoder().encode(source).byteLength;
  if (sourceBytes > MERMAID_LIMITS.maxSourceBytes) {
    return { ok: false, reason: "size", message: "Diagram source is too large to render safely." };
  }

  if (hasUnsafeMermaidSource(source)) {
    return { ok: false, reason: "unsafe", message: "Diagram source contains unsafe directives or resources." };
  }

  const lines = source.split("\n").length;
  const statements = countMermaidStatements(source);
  const edges = source.match(MERMAID_ARROW_PATTERN)?.length ?? 0;
  MERMAID_ARROW_PATTERN.lastIndex = 0;
  const nodes = estimateMermaidNodes(source);
  if (
    lines > MERMAID_LIMITS.maxLines ||
    statements > MERMAID_LIMITS.maxStatements ||
    edges > MERMAID_LIMITS.maxEdges ||
    nodes > MERMAID_LIMITS.maxNodes
  ) {
    return { ok: false, reason: "complexity", message: "Diagram is too complex to render safely." };
  }

  return { ok: true };
}

export function guardGraphvizSource(source: string): GraphvizGuardResult {
  if (source.length > GRAPHVIZ_LIMITS.maxSourceBytes) {
    return { ok: false, reason: "size", message: "Diagram source is too large to render safely." };
  }
  const sourceBytes = new TextEncoder().encode(source).byteLength;
  if (sourceBytes > GRAPHVIZ_LIMITS.maxSourceBytes) {
    return { ok: false, reason: "size", message: "Diagram source is too large to render safely." };
  }

  if (hasUnsafeGraphvizSource(source)) {
    return { ok: false, reason: "unsafe", message: "Diagram source contains unsafe directives or resources." };
  }

  const lines = source.split("\n").length;
  const edges = source.match(GRAPHVIZ_EDGE_PATTERN)?.length ?? 0;
  GRAPHVIZ_EDGE_PATTERN.lastIndex = 0;
  const nodes = estimateGraphvizNodes(source);
  if (
    lines > GRAPHVIZ_LIMITS.maxLines ||
    edges > GRAPHVIZ_LIMITS.maxEdges ||
    nodes > GRAPHVIZ_LIMITS.maxNodes
  ) {
    return { ok: false, reason: "complexity", message: "Diagram is too complex to render safely." };
  }

  return { ok: true };
}

export function guardDiagramSource(kind: DiagramKind, source: string): DiagramGuardResult {
  return kind === "graphviz" ? guardGraphvizSource(source) : guardMermaidSource(source);
}

export function mermaidConfigForTheme(theme: ResolvedThemeMode): MermaidConfig {
  return {
    arrowMarkerAbsolute: false,
    deterministicIds: false,
    flowchart: { htmlLabels: false },
    htmlLabels: false,
    logLevel: "fatal",
    maxEdges: MERMAID_LIMITS.maxEdges,
    maxTextSize: MERMAID_LIMITS.maxSourceBytes,
    secure: [
      "dompurifyConfig",
      "flowchart",
      "htmlLabels",
      "maxEdges",
      "maxTextSize",
      "secure",
      "securityLevel",
      "startOnLoad",
      "theme",
      "themeCSS",
      "themeVariables",
    ],
    securityLevel: "strict",
    startOnLoad: false,
    suppressErrorRendering: true,
    theme: theme === "dark" ? "dark" : "default",
  };
}

/**
 * Graphviz writes black strokes and fills by default, which vanish on the dark
 * theme. Explicit colours in the DOT source still win over these defaults.
 */
export function graphvizRenderOptions(theme: ResolvedThemeMode): GraphvizRenderOptions {
  const options: GraphvizRenderOptions = {
    format: "svg",
    graphAttributes: { bgcolor: "transparent" },
  };
  if (theme !== "dark") return options;

  return {
    ...options,
    graphAttributes: { ...options.graphAttributes, fontcolor: DIAGRAM_DARK_FOREGROUND },
    nodeAttributes: { color: DIAGRAM_DARK_FOREGROUND, fontcolor: DIAGRAM_DARK_FOREGROUND },
    edgeAttributes: { color: DIAGRAM_DARK_FOREGROUND, fontcolor: DIAGRAM_DARK_FOREGROUND },
  };
}

export function isSafeDiagramSvgReference(value: string) {
  const normalized = normalizeCssEscapes(value).trim();
  if (!normalized) return true;
  if (/@import|(?:expression|behavior)\s*\(|-moz-binding/i.test(normalized)) return false;
  if (/(?:javascript|data|blob|file|https?|ftp):|(?:^|[\s("'=])\/\//i.test(normalized)) return false;

  for (const match of normalized.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) {
    if (!/^#[A-Za-z_][\w:.-]*$/.test(match[2]?.trim() ?? "")) return false;
  }

  return true;
}

function stripSvgProlog(svg: string) {
  return svg
    .replace(/<\?xml[\s\S]*?\?>/gi, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
}

export function sanitizeDiagramSvg(svg: string) {
  if (typeof DOMPurify.sanitize !== "function" || typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
    throw new DiagramSanitizerUnavailableError();
  }

  const clean = DOMPurify.sanitize(stripSvgProlog(svg), {
    ALLOW_UNKNOWN_PROTOCOLS: false,
    FORBID_ATTR: ["href", "src", "xlink:href"],
    FORBID_TAGS: ["a", "embed", "foreignObject", "iframe", "image", "object", "script", "use"],
    USE_PROFILES: { svg: true, svgFilters: true },
  });
  const parsed = new DOMParser().parseFromString(clean, "image/svg+xml");
  const root = parsed.documentElement;
  if (root.localName !== "svg" || parsed.querySelector("parsererror")) {
    throw new Error("Diagram renderer returned invalid SVG.");
  }

  for (const forbidden of Array.from(root.querySelectorAll(DIAGRAM_FORBIDDEN_ELEMENTS))) {
    forbidden.remove();
  }

  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (
        name.startsWith("on") ||
        DIAGRAM_REDIRECT_ATTRIBUTES.has(name) ||
        ((name === "style" || DIAGRAM_URL_ATTRIBUTES.has(name)) && !isSafeDiagramSvgReference(attribute.value))
      ) {
        element.removeAttribute(attribute.name);
      }
    }

    if (element.localName === "style" && !isSafeDiagramSvgReference(element.textContent ?? "")) {
      element.remove();
    }
  }

  if (!root.hasAttribute("xmlns")) root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return new XMLSerializer().serializeToString(root);
}

function svgLength(value: string | undefined) {
  if (!value) return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(px|pt)?\s*$/i.exec(value);
  if (!match) return null;
  const parsed = Number.parseFloat(match[1] ?? "");
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return (match[2] ?? "").toLowerCase() === "pt" ? parsed * (4 / 3) : parsed;
}

function svgViewBoxSize(value: string | undefined) {
  if (!value) return null;
  const parts = value.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) return null;
  const width = parts[2] ?? 0;
  const height = parts[3] ?? 0;
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * Reads the intrinsic size the renderer wrote into the SVG. A percentage width
 * (or no width at all) falls back to the viewBox so rasterization keeps the
 * diagram's real aspect ratio instead of the browser's 300×150 default.
 * Graphviz reports points, which are converted to CSS pixels.
 */
export function diagramSvgIntrinsicSize(svg: string): { width: number; height: number } | null {
  const svgTag = /<svg\b[^>]*>/i.exec(svg)?.[0];
  if (!svgTag) return null;

  const width = svgLength(/\bwidth\s*=\s*"([^"]*)"/i.exec(svgTag)?.[1]);
  const height = svgLength(/\bheight\s*=\s*"([^"]*)"/i.exec(svgTag)?.[1]);
  if (width && height) return { width, height };

  return svgViewBoxSize(/\bviewBox\s*=\s*"([^"]*)"/i.exec(svgTag)?.[1]);
}

function svgForRasterization(svg: string, size: { width: number; height: number }) {
  try {
    const document = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = document.documentElement;
    if (root.localName !== "svg" || document.querySelector("parsererror")) return svg;
    root.setAttribute("width", String(size.width));
    root.setAttribute("height", String(size.height));
    if (!root.hasAttribute("xmlns")) root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    return new XMLSerializer().serializeToString(root);
  } catch {
    return svg;
  }
}

function loadSvgImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not rasterize the diagram."));
    image.src = url;
  });
}

function pngScaleForSize(size: { width: number; height: number }) {
  const longestSide = Math.max(size.width, size.height);
  if (!Number.isFinite(longestSide) || longestSide <= 0) return DIAGRAM_PNG_EXPORT_SCALE;
  return Math.min(DIAGRAM_PNG_EXPORT_SCALE, DIAGRAM_PNG_MAX_DIMENSION / longestSide);
}

export async function renderDiagramPngBlob(
  svg: string,
  theme: ResolvedThemeMode,
): Promise<Blob> {
  const intrinsicSize = diagramSvgIntrinsicSize(svg) ?? { width: 800, height: 600 };
  const scale = pngScaleForSize(intrinsicSize);
  const width = Math.max(1, Math.round(intrinsicSize.width * scale));
  const height = Math.max(1, Math.round(intrinsicSize.height * scale));
  const source = svgForRasterization(svg, intrinsicSize);
  const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml" }));

  try {
    const image = await loadSvgImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create a canvas for the diagram.");

    context.fillStyle = theme === "dark" ? DIAGRAM_DARK_BACKGROUND : DIAGRAM_LIGHT_BACKGROUND;
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Could not encode the diagram as PNG.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function copyDiagramPngToClipboard(blob: Blob) {
  if (typeof ClipboardItem === "undefined") return false;
  if (typeof navigator === "undefined" || typeof navigator.clipboard?.write !== "function") return false;

  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}

export function diagramExportFileName(index: number, extension: "png" | "svg") {
  return `diagram-${Math.max(1, index)}.${extension}`;
}

function diagramArtifactId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().slice(0, 8);
  }
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Groups the editable source and the rendered files for one diagram in a
 * workspace folder, so saving twice never overwrites an earlier diagram.
 */
export function diagramArtifactPaths(
  kind: DiagramKind,
  index: number,
  now = new Date(),
  randomId = diagramArtifactId(),
) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
  const directory = `diagrams/${kind}-${stamp}-${Math.max(1, index)}-${randomId}`;
  return {
    directory,
    source: `${directory}/diagram.${kind === "mermaid" ? "mmd" : "gv"}`,
    png: `${directory}/diagram.png`,
    svg: `${directory}/diagram.svg`,
  };
}

export function mermaidArtifactPaths(
  index: number,
  now = new Date(),
  randomId = diagramArtifactId(),
) {
  return diagramArtifactPaths("mermaid", index, now, randomId);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function clearDiagramFeedback(element: HTMLElement) {
  const previousTimer = diagramFeedbackTimers.get(element);
  if (previousTimer === undefined) return;
  window.clearTimeout(previousTimer);
  diagramFeedbackTimers.delete(element);
}

function flashDiagramFeedback(element: HTMLElement, message: string, onHidden?: () => void) {
  clearDiagramFeedback(element);

  const timer = window.setTimeout(() => {
    diagramFeedbackTimers.delete(element);
    onHidden?.();
  }, DIAGRAM_FEEDBACK_DELAY_MS);
  diagramFeedbackTimers.set(element, timer);
  element.textContent = message;
}

function flashDiagramStatus(element: HTMLElement, message: string) {
  const status = element.querySelector("[data-openwork-diagram-status]");
  if (!(status instanceof HTMLElement)) return;

  status.hidden = false;
  flashDiagramFeedback(status, message, () => {
    if (status.isConnected) status.hidden = true;
  });
}

function flashDiagramButton(button: HTMLButtonElement, message: string) {
  const original = button.dataset.openworkDiagramLabel ?? button.textContent ?? "";
  flashDiagramFeedback(button, message, () => {
    if (button.isConnected) button.textContent = original;
  });
}

class DiagramTimeoutError extends Error {}
class DiagramSanitizerUnavailableError extends Error {}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number) {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new DiagramTimeoutError()), timeoutMs);
    void promise.then(resolve, reject).finally(() => globalThis.clearTimeout(timer));
  });
}

async function loadMermaidRuntime() {
  mermaidRuntimePromise ??= import("mermaid").then((module) => module.default);
  try {
    return await mermaidRuntimePromise;
  } catch (cause) {
    mermaidRuntimePromise = null;
    throw cause;
  }
}

async function loadGraphvizRuntime() {
  graphvizRuntimePromise ??= import("@viz-js/viz")
    .then((module) => module.instance() as unknown as Promise<GraphvizRuntime>);
  try {
    return await graphvizRuntimePromise;
  } catch (cause) {
    graphvizRuntimePromise = null;
    throw cause;
  }
}

function enqueueDiagramRender<T>(render: () => Promise<T>) {
  const result = diagramRenderQueue.then(render, render);
  diagramRenderQueue = result.then(() => undefined, () => undefined);
  return result;
}

export async function renderMermaidSource(
  source: string,
  theme: ResolvedThemeMode,
  options: { loadRuntime?: MermaidRuntimeLoader; timeoutMs?: number } = {},
): Promise<MermaidRenderResult> {
  const guard = guardMermaidSource(source);
  if (!guard.ok) return { status: "source", reason: guard.reason };

  const loadRuntime = options.loadRuntime ?? loadMermaidRuntime;
  const timeoutMs = options.timeoutMs ?? MERMAID_LIMITS.renderTimeoutMs;

  return enqueueDiagramRender(async () => {
    let loaded = false;
    try {
      const rendered = await withTimeout((async () => {
        const runtime = await loadRuntime();
        loaded = true;
        runtime.initialize(mermaidConfigForTheme(theme));
        diagramRenderId += 1;
        return runtime.render(`openwork-mermaid-${diagramRenderId}`, source);
      })(), timeoutMs);

      return { status: "rendered", svg: sanitizeDiagramSvg(rendered.svg) };
    } catch (cause) {
      if (cause instanceof DiagramTimeoutError) return { status: "source", reason: "timeout" };
      if (cause instanceof DiagramSanitizerUnavailableError || !loaded) return { status: "source", reason: "unavailable" };
      return { status: "source", reason: "invalid" };
    }
  });
}

export async function renderGraphvizSource(
  source: string,
  theme: ResolvedThemeMode,
  options: { loadRuntime?: GraphvizRuntimeLoader; timeoutMs?: number } = {},
): Promise<GraphvizRenderResult> {
  const guard = guardGraphvizSource(source);
  if (!guard.ok) return { status: "source", reason: guard.reason };

  const loadRuntime = options.loadRuntime ?? loadGraphvizRuntime;
  const timeoutMs = options.timeoutMs ?? GRAPHVIZ_LIMITS.renderTimeoutMs;

  return enqueueDiagramRender(async () => {
    let loaded = false;
    try {
      const output = await withTimeout((async () => {
        const runtime = await loadRuntime();
        loaded = true;
        const rendered = runtime.render(source, graphvizRenderOptions(theme));
        if (rendered.status !== "success" || typeof rendered.output !== "string" || !rendered.output.trim()) {
          throw new Error("Graphviz could not render the diagram.");
        }
        return rendered.output;
      })(), timeoutMs);

      return { status: "rendered", svg: sanitizeDiagramSvg(output) };
    } catch (cause) {
      if (cause instanceof DiagramTimeoutError) return { status: "source", reason: "timeout" };
      if (cause instanceof DiagramSanitizerUnavailableError || !loaded) return { status: "source", reason: "unavailable" };
      return { status: "source", reason: "invalid" };
    }
  });
}

export type DiagramRenderOptions = {
  loadMermaidRuntime?: MermaidRuntimeLoader;
  loadGraphvizRuntime?: GraphvizRuntimeLoader;
  timeoutMs?: number;
};

export function renderDiagramSource(
  kind: DiagramKind,
  source: string,
  theme: ResolvedThemeMode,
  options: DiagramRenderOptions = {},
): Promise<DiagramRenderResult> {
  if (kind === "graphviz") {
    return renderGraphvizSource(source, theme, {
      loadRuntime: options.loadGraphvizRuntime,
      timeoutMs: options.timeoutMs,
    });
  }
  return renderMermaidSource(source, theme, {
    loadRuntime: options.loadMermaidRuntime,
    timeoutMs: options.timeoutMs,
  });
}

function sourceStatus(reason: Exclude<DiagramRenderResult, { status: "rendered" }>["reason"]) {
  if (reason === "size") return t("mermaid.source_too_large");
  if (reason === "complexity") return t("mermaid.source_too_complex");
  if (reason === "unsafe") return t("mermaid.source_unsafe");
  if (reason === "timeout") return t("mermaid.source_timeout");
  if (reason === "unavailable") return t("mermaid.source_unavailable");
  return t("mermaid.source_invalid");
}

function diagramKindOf(element: HTMLElement): DiagramKind {
  return element.dataset.openworkDiagram === "graphviz" ? "graphviz" : "mermaid";
}

function setDiagramExportVisible(element: HTMLElement, visible: boolean) {
  element.classList.toggle("hidden", !visible);
  element.classList.toggle("flex", visible);
}

function setDiagramView(element: HTMLElement, view: "rendered" | "source") {
  const rendered = element.querySelector("[data-openwork-diagram-rendered]");
  const source = element.querySelector("[data-openwork-diagram-source]");
  const renderedButton = element.querySelector("[data-openwork-diagram-view='rendered']");
  const sourceButton = element.querySelector("[data-openwork-diagram-view='source']");
  if (!(rendered instanceof HTMLElement) || !(source instanceof HTMLElement)) return;

  const showRendered = view === "rendered" && diagramSvgByElement.has(element);
  rendered.hidden = !showRendered;
  source.hidden = showRendered;
  element.dataset.openworkDiagramState = showRendered ? "rendered" : "source";
  renderedButton?.setAttribute("aria-pressed", String(showRendered));
  sourceButton?.setAttribute("aria-pressed", String(!showRendered));
  renderedButton?.classList.toggle("bg-muted", showRendered);
  renderedButton?.classList.toggle("text-foreground", showRendered);
  sourceButton?.classList.toggle("bg-muted", !showRendered);
  sourceButton?.classList.toggle("text-foreground", !showRendered);
}

async function enhanceDiagramElement(
  element: HTMLElement,
  theme: ResolvedThemeMode,
  signal: AbortSignal,
  canSave: boolean,
) {
  const code = element.querySelector("[data-openwork-diagram-source] code");
  const renderedPane = element.querySelector("[data-openwork-diagram-rendered]");
  const renderedButton = element.querySelector("[data-openwork-diagram-view='rendered']");
  const exportGroup = element.querySelector("[data-openwork-diagram-export]");
  const saveButton = element.querySelector("[data-openwork-diagram-save]");
  const status = element.querySelector("[data-openwork-diagram-status]");
  if (!(code instanceof HTMLElement) || !(renderedPane instanceof HTMLElement)) return;
  if (saveButton instanceof HTMLButtonElement) saveButton.hidden = !canSave;

  element.setAttribute("aria-busy", "true");
  if (status instanceof HTMLElement) {
    clearDiagramFeedback(status);
    status.hidden = false;
    status.textContent = t("mermaid.rendering");
  }

  const result = await renderDiagramSource(diagramKindOf(element), code.textContent ?? "", theme);
  if (signal.aborted || !element.isConnected) return;
  const preserveSource = diagramSvgByElement.has(element) && element.dataset.openworkDiagramState === "source";

  element.setAttribute("aria-busy", "false");
  if (result.status === "source") {
    diagramSvgByElement.delete(element);
    renderedPane.replaceChildren();
    element.dataset.openworkDiagramReason = result.reason;
    if (renderedButton instanceof HTMLButtonElement) renderedButton.disabled = true;
    if (exportGroup instanceof HTMLElement) setDiagramExportVisible(exportGroup, false);
    if (status instanceof HTMLElement) status.textContent = sourceStatus(result.reason);
    setDiagramView(element, "source");
    return;
  }

  delete element.dataset.openworkDiagramReason;
  renderedPane.innerHTML = result.svg;
  diagramSvgByElement.set(element, result.svg);
  element.dataset.openworkDiagramTheme = theme;
  if (renderedButton instanceof HTMLButtonElement) renderedButton.disabled = false;
  if (exportGroup instanceof HTMLElement) setDiagramExportVisible(exportGroup, true);
  if (status instanceof HTMLElement) status.hidden = true;
  setDiagramView(element, preserveSource ? "source" : "rendered");
}

function diagramThemeOf(element: HTMLElement): ResolvedThemeMode {
  return element.dataset.openworkDiagramTheme === "dark" ? "dark" : "light";
}

async function copyDiagram(diagram: HTMLElement, button: HTMLButtonElement, index: number) {
  const svg = diagramSvgByElement.get(diagram);
  if (!svg) return;

  button.disabled = true;
  try {
    const blob = await renderDiagramPngBlob(svg, diagramThemeOf(diagram));
    if (await copyDiagramPngToClipboard(blob)) {
      flashDiagramStatus(diagram, t("mermaid.copied"));
      flashDiagramButton(button, t("mermaid.button_copied"));
      return;
    }

    downloadBlob(blob, diagramExportFileName(index, "png"));
    flashDiagramStatus(diagram, t("mermaid.copy_fallback"));
    flashDiagramButton(button, t("mermaid.button_downloaded"));
  } catch {
    flashDiagramStatus(diagram, t("mermaid.export_failed"));
    flashDiagramButton(button, t("mermaid.button_failed"));
  } finally {
    button.disabled = false;
  }
}

async function saveDiagram(
  diagram: HTMLElement,
  button: HTMLButtonElement,
  index: number,
  onSave: DiagramArtifactSaveHandler,
) {
  const svg = diagramSvgByElement.get(diagram);
  const code = diagram.querySelector("[data-openwork-diagram-source] code");
  if (!svg || !(code instanceof HTMLElement)) return;

  button.disabled = true;
  try {
    const png = await renderDiagramPngBlob(svg, diagramThemeOf(diagram));
    const saved = await onSave({
      kind: diagramKindOf(diagram),
      source: code.textContent ?? "",
      svg,
      png,
      index,
    });

    if (!saved) {
      flashDiagramStatus(diagram, t("mermaid.save_unavailable"));
      flashDiagramButton(button, t("mermaid.button_failed"));
      return;
    }

    flashDiagramStatus(diagram, t("mermaid.saved", { path: saved.path }));
    flashDiagramButton(button, t("mermaid.button_saved"));
  } catch {
    flashDiagramStatus(diagram, t("mermaid.save_failed"));
    flashDiagramButton(button, t("mermaid.button_failed"));
  } finally {
    button.disabled = false;
  }
}

async function downloadDiagram(
  diagram: HTMLElement,
  button: HTMLButtonElement,
  format: "png" | "svg",
  index: number,
) {
  const svg = diagramSvgByElement.get(diagram);
  if (!svg) return;

  button.disabled = true;
  try {
    const blob = format === "svg"
      ? new Blob([svg], { type: "image/svg+xml" })
      : await renderDiagramPngBlob(svg, diagramThemeOf(diagram));
    downloadBlob(blob, diagramExportFileName(index, format));
    flashDiagramStatus(diagram, t("mermaid.downloaded", { format: format.toUpperCase() }));
  } catch {
    flashDiagramStatus(diagram, t("mermaid.download_failed", { format: format.toUpperCase() }));
  } finally {
    button.disabled = false;
  }
}

export function useDiagramEnhancer(
  rootRef: RefObject<HTMLElement | null>,
  /** Identity of the rendered content; diagrams are re-enhanced when it changes. */
  content: unknown,
  enabled = true,
  onSave?: DiagramArtifactSaveHandler,
) {
  const theme = useSyncExternalStore(subscribeToTheme, getResolvedThemeMode, getResolvedThemeMode);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !enabled) return;

    const controller = new AbortController();
    const diagrams = Array.from(root.querySelectorAll("[data-openwork-diagram]"))
      .filter((element): element is HTMLElement => element instanceof HTMLElement);

    const handleClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest("button");
      const diagram = button?.closest("[data-openwork-diagram]");
      if (!(button instanceof HTMLButtonElement) || !(diagram instanceof HTMLElement)) return;

      const view = button.dataset.openworkDiagramView;
      if (view === "source" || view === "rendered") {
        event.preventDefault();
        setDiagramView(diagram, view);
        return;
      }

      const index = diagrams.indexOf(diagram) + 1;
      if (button.hasAttribute("data-openwork-diagram-save")) {
        if (!onSave) return;
        event.preventDefault();
        void saveDiagram(diagram, button, index, onSave);
        return;
      }

      if (button.hasAttribute("data-openwork-diagram-copy")) {
        event.preventDefault();
        void copyDiagram(diagram, button, index);
        return;
      }

      const format = button.dataset.openworkDiagramDownload;
      if (format !== "png" && format !== "svg") return;

      event.preventDefault();
      void downloadDiagram(diagram, button, format, index);
    };

    root.addEventListener("click", handleClick);
    for (const diagram of diagrams) {
      void enhanceDiagramElement(diagram, theme, controller.signal, Boolean(onSave));
    }

    return () => {
      controller.abort();
      root.removeEventListener("click", handleClick);
    };
  }, [content, enabled, onSave, rootRef, theme]);
}

// Backwards-compatible aliases for the Mermaid-only API. New code should use
// the diagram-prefixed names.
export const useMermaidEnhancer = useDiagramEnhancer;
export const isSafeMermaidSvgReference = isSafeDiagramSvgReference;
export const sanitizeMermaidSvg = sanitizeDiagramSvg;
export const mermaidSvgIntrinsicSize = diagramSvgIntrinsicSize;
export const renderMermaidPngBlob = renderDiagramPngBlob;
export const copyMermaidPngToClipboard = copyDiagramPngToClipboard;
export const mermaidExportFileName = diagramExportFileName;
