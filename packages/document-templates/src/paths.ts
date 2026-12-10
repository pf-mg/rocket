export const TEMPLATE_MANIFEST_FILE = "template.json";
export const TEMPLATE_LAYOUT_FILE = "layout.html";
export const TEMPLATE_INSTRUCTIONS_FILE = "instructions.md";

export const TEMPLATE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TEMPLATE_SLUG_MAX_LENGTH = 64;
export const TEMPLATE_MAX_PATH_COMPONENT_BYTES = 255;
export const TEMPLATE_MAX_PATH_BYTES = 512;

const WINDOWS_RESERVED_PATH_COMPONENT =
  /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/i;
const FORBIDDEN_PATH_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const textEncoder = new TextEncoder();

function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

/**
 * Normalizes a path inside a template package. This is deliberately stricter
 * than a generic workspace path: templates are portable artifacts, so absolute
 * paths, traversal, drive letters, ADS, Windows devices and trailing dots are
 * never valid.
 */
export function normalizeTemplateRelativePath(input: unknown): string {
  const raw = String(input ?? "");
  if (!raw.trim()) throw new Error("Template path is required");
  if (FORBIDDEN_PATH_CHARS.test(raw)) throw new Error("Template path contains control characters");
  if (raw.includes("\u0000")) throw new Error("Template path contains a null byte");

  let normalized = raw.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error("Template path must be relative");
  }
  normalized = normalized.replace(/^\.\//, "");

  const parts = normalized.split("/").filter((part) => part.length > 0);
  if (!parts.length) throw new Error("Template path is required");
  if (parts.length > 32) throw new Error("Template path has too many segments");

  for (const part of parts) {
    if (part === "." || part === "..") throw new Error("Template path traversal is not allowed");
    if (part.includes(":")) throw new Error("Template path components must not contain colons");
    if (/[. ]$/.test(part)) throw new Error("Template path components must not end with a dot or space");
    if (WINDOWS_RESERVED_PATH_COMPONENT.test(part)) {
      throw new Error("Template path components must not use Windows reserved device names");
    }
    if (utf8ByteLength(part) > TEMPLATE_MAX_PATH_COMPONENT_BYTES) {
      throw new Error("Template path component is too long");
    }
  }

  const result = parts.join("/");
  if (utf8ByteLength(result) > TEMPLATE_MAX_PATH_BYTES) {
    throw new Error("Template path is too long");
  }
  return result;
}

export function isSafeTemplateRelativePath(input: unknown): boolean {
  try {
    normalizeTemplateRelativePath(input);
    return true;
  } catch {
    return false;
  }
}

export function slugifyTemplateName(name: string, fallback = "template"): string {
  let base = name
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) base = fallback;
  if (base.length > TEMPLATE_SLUG_MAX_LENGTH) {
    base = base.slice(0, TEMPLATE_SLUG_MAX_LENGTH).replace(/-+$/g, "");
  }
  if (!TEMPLATE_SLUG_PATTERN.test(base)) return fallback;
  return base;
}

export function isTemplateSlug(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= TEMPLATE_SLUG_MAX_LENGTH
    && TEMPLATE_SLUG_PATTERN.test(value);
}

/**
 * The optional reference file (`examples/source.pdf` etc.) is an authoring aid,
 * not part of the renderable package. It should not count against the package
 * byte/file limits so that a large PDF/DOCX can travel with a template export.
 */
export function isTemplateReferencePath(path: string): boolean {
  return /^examples\/source\.[^/]+$/.test(path);
}

export function mimeTypeForTemplatePath(path: string): string {
  const extension = path.trim().toLowerCase().split(".").pop() ?? "";
  switch (extension) {
    case "html":
    case "htm":
      return "text/html; charset=utf-8";
    case "css":
      return "text/css; charset=utf-8";
    case "json":
      return "application/json; charset=utf-8";
    case "md":
    case "markdown":
      return "text/markdown; charset=utf-8";
    case "txt":
      return "text/plain; charset=utf-8";
    case "xml":
      return "application/xml; charset=utf-8";
    case "svg":
      return "image/svg+xml; charset=utf-8";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "avif":
      return "image/avif";
    case "ico":
      return "image/x-icon";
    case "woff":
      return "font/woff";
    case "woff2":
      return "font/woff2";
    case "ttf":
      return "font/ttf";
    case "otf":
      return "font/otf";
    case "pdf":
      return "application/pdf";
    default:
      return "application/octet-stream";
  }
}

export function isTextTemplateMime(mime: string): boolean {
  return mime.startsWith("text/")
    || mime === "application/json; charset=utf-8"
    || mime === "application/xml; charset=utf-8"
    || mime === "image/svg+xml; charset=utf-8";
}
