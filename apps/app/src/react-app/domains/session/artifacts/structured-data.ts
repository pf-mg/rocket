import { parse, printParseErrorCode, type ParseError } from "jsonc-parser";

export type StructuredDataKind = "json" | "jsonc" | "xml";

export const MAX_STRUCTURED_DATA_CHARS = 2_000_000;

export type XmlAttribute = {
  name: string;
  value: string;
};

export type XmlElement = {
  type: "element";
  name: string;
  attributes: XmlAttribute[];
  children: XmlElement[];
  text: string | null;
};

export type StructuredParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export function structuredDataKindForPath(path: string): StructuredDataKind | null {
  const clean = path.split(/[?#]/)[0] ?? path;
  const extension = clean.split(".").pop()?.toLowerCase();
  if (extension === "json") return "json";
  if (extension === "jsonc") return "jsonc";
  if (extension === "xml") return "xml";
  return null;
}

export function parseStructuredJson(content: string): StructuredParseResult<unknown> {
  if (!content.trim()) {
    return { ok: false, error: "Empty JSON document." };
  }

  const errors: ParseError[] = [];
  const value = parse(content, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length > 0) {
    return {
      ok: false,
      error: errors
        .map((error) => `${printParseErrorCode(error.error)} at offset ${error.offset}`)
        .join("; "),
    };
  }

  return { ok: true, value };
}

export function parseStructuredXml(content: string): StructuredParseResult<XmlElement> {
  if (!content.trim()) {
    return { ok: false, error: "Empty XML document." };
  }
  if (typeof DOMParser === "undefined") {
    return { ok: false, error: "XML parsing is not available in this environment." };
  }

  const document = new DOMParser().parseFromString(content, "application/xml");
  const parserError = document.getElementsByTagName("parsererror")[0];
  if (parserError) {
    return {
      ok: false,
      error: (parserError.textContent ?? "Invalid XML document.").trim().slice(0, 500),
    };
  }

  const root = document.documentElement;
  if (!root) {
    return { ok: false, error: "XML document has no root element." };
  }

  return { ok: true, value: convertXmlElement(root) };
}

function convertXmlElement(element: Element): XmlElement {
  const attributes = Array.from(element.attributes).map((attribute) => ({
    name: attribute.name,
    value: attribute.value,
  }));
  const children = Array.from(element.children).map(convertXmlElement);
  const text = Array.from(element.childNodes)
    .filter((node) => node.nodeType === 3)
    .map((node) => node.textContent ?? "")
    .join("")
    .trim();

  return {
    type: "element",
    name: element.tagName,
    attributes,
    children,
    text: text || null,
  };
}

export function jsonPathForKey(parentPath: string, key: string): string {
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return `${parentPath}.${key}`;
  }
  return `${parentPath}[${JSON.stringify(key)}]`;
}

export function jsonPathForIndex(parentPath: string, index: number): string {
  return `${parentPath}[${index}]`;
}

export function xmlPathForChild(parentPath: string, name: string, index: number): string {
  return `${parentPath}/${name}[${index}]`;
}

export function xmlPathForAttribute(parentPath: string, name: string): string {
  return `${parentPath}/@${name}`;
}
