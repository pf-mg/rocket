import { parse, printParseErrorCode, type ParseError } from "jsonc-parser";

import { t } from "@/i18n";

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

function jsonParseErrorMessage(code: ParseError["error"]): string {
  switch (printParseErrorCode(code)) {
    case "InvalidSymbol":
      return t("tree.error_json_invalid_symbol");
    case "InvalidNumberFormat":
      return t("tree.error_json_invalid_number");
    case "PropertyNameExpected":
      return t("tree.error_json_property_name");
    case "ValueExpected":
      return t("tree.error_json_value");
    case "ColonExpected":
      return t("tree.error_json_colon");
    case "CommaExpected":
      return t("tree.error_json_comma");
    case "CloseBraceExpected":
      return t("tree.error_json_close_brace");
    case "CloseBracketExpected":
      return t("tree.error_json_close_bracket");
    case "EndOfFileExpected":
      return t("tree.error_json_end_of_file");
    case "InvalidCommentToken":
      return t("tree.error_json_invalid_comment");
    case "UnexpectedEndOfComment":
      return t("tree.error_json_end_comment");
    case "UnexpectedEndOfString":
      return t("tree.error_json_end_string");
    case "UnexpectedEndOfNumber":
      return t("tree.error_json_end_number");
    case "InvalidUnicode":
      return t("tree.error_json_unicode");
    case "InvalidEscapeCharacter":
      return t("tree.error_json_escape");
    case "InvalidCharacter":
      return t("tree.error_json_invalid_character");
    default:
      return t("tree.error_json_unknown");
  }
}

export function parseStructuredJson(content: string): StructuredParseResult<unknown> {
  if (!content.trim()) {
    return { ok: false, error: t("tree.error_empty_json") };
  }

  const errors: ParseError[] = [];
  const value = parse(content, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length > 0) {
    const first = errors[0];
    if (!first) return { ok: false, error: t("tree.error_json_unknown") };

    return {
      ok: false,
      error: t("tree.error_json_location", {
        message: jsonParseErrorMessage(first.error),
        offset: first.offset,
      }),
    };
  }

  return { ok: true, value };
}

export function parseStructuredXml(content: string): StructuredParseResult<XmlElement> {
  if (!content.trim()) {
    return { ok: false, error: t("tree.error_empty_xml") };
  }
  if (typeof DOMParser === "undefined") {
    return { ok: false, error: t("tree.error_xml_unavailable") };
  }

  const document = new DOMParser().parseFromString(content, "application/xml");
  const parserError = document.getElementsByTagName("parsererror")[0];
  if (parserError) {
    return { ok: false, error: t("tree.error_invalid_xml") };
  }

  const root = document.documentElement;
  if (!root) {
    return { ok: false, error: t("tree.error_no_root") };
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
