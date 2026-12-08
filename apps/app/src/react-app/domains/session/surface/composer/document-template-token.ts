import { t } from "@/i18n";

/**
 * Fields carried by a `[document-template …]` composer draft token.
 * The draft stores only this compact token; the full instruction is written
 * when the prompt is sent, so the composer can show a compact pill.
 */
export type DocumentTemplateToken = {
  slug: string;
  name: string;
  kind: string;
  path: string;
};

export const DOCUMENT_TEMPLATE_TOKEN_RE_SOURCE = String.raw`\[document-template [^\]]+\]`;

const FIELD_SEPARATOR = "|";

function encodeField(value: string) {
  return value.replaceAll("%", "%25").replaceAll("|", "%7C").replaceAll("]", "%5D");
}

function decodeField(value: string) {
  return value.replaceAll("%5D", "]").replaceAll("%7C", "|").replaceAll("%25", "%");
}

export function encodeDocumentTemplateToken(token: DocumentTemplateToken) {
  const fields = [token.slug, token.name, token.kind, token.path].map(encodeField);
  return `[document-template ${fields.join(FIELD_SEPARATOR)}]`;
}

export function parseDocumentTemplateToken(segment: string): DocumentTemplateToken | null {
  const match = segment.match(/^\[document-template (.+)\]$/);
  if (!match?.[1]) return null;
  const fields = match[1].split(FIELD_SEPARATOR).map(decodeField);
  const [slug, name, kind, path] = fields;
  if (fields.length !== 4 || !slug || !name || !kind || !path) return null;
  return { slug, name, kind, path };
}

export function documentTemplatePrompt(token: DocumentTemplateToken) {
  return t("composer.document_template_prompt", {
    name: token.name,
    slug: token.slug,
    kind: token.kind,
  });
}

/** Fallback when the sender cannot fetch the package contents inline. */
export function documentTemplatePathPrompt(token: DocumentTemplateToken) {
  return t("composer.document_template_path_prompt", {
    name: token.name,
    slug: token.slug,
    kind: token.kind,
    path: token.path,
  });
}
