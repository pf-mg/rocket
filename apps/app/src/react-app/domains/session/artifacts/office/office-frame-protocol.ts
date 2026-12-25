export type OfficeKind = "document" | "slides";

/** Messages the sandboxed frame sends to the app. Treat them as untrusted. */
export type OfficeFrameEvent =
  | { type: "ready" }
  | { type: "loaded" }
  | { type: "failed" }
  | { type: "scale"; scale: number }
  | { type: "link"; url: string };

/** `zoom: null` fits the page to the panel width. */
export type OfficeFrameCommand =
  | { type: "open"; data: ArrayBuffer }
  | { type: "zoom"; zoom: number | null };

export const OFFICE_MIN_ZOOM = 0.25;
export const OFFICE_MAX_ZOOM = 4;

export function clampOfficeZoom(zoom: number) {
  return Math.min(OFFICE_MAX_ZOOM, Math.max(OFFICE_MIN_ZOOM, zoom));
}

export function parseOfficeFrameEvent(value: unknown): OfficeFrameEvent | null {
  if (typeof value !== "object" || value === null || !("type" in value)) return null;
  switch (value.type) {
    case "ready":
    case "loaded":
    case "failed":
      return { type: value.type };
    case "scale":
      return "scale" in value && typeof value.scale === "number" && Number.isFinite(value.scale) && value.scale > 0
        ? { type: "scale", scale: value.scale }
        : null;
    case "link": {
      const url = "url" in value ? safeOfficeLink(value.url) : null;
      return url ? { type: "link", url } : null;
    }
    default:
      return null;
  }
}

/** Only web and mail links may leave a document; never file:, javascript:, or app schemes. */
export function safeOfficeLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
