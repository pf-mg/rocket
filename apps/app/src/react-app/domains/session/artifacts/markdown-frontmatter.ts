export type MarkdownFrontmatter = {
  /** YAML between the `---` markers, or null when the document has none. */
  frontmatter: string | null;
  body: string;
};

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;
const YAML_KEY_LINE = /^(?!- )[^\s#:][^:]*:(?:\s|$)/;

/**
 * Splits the leading YAML block from a markdown document. A document may also
 * open with a `---` horizontal rule, so the block only counts as frontmatter
 * when it is empty or its first meaningful line is a YAML key.
 */
export function splitMarkdownFrontmatter(content: string): MarkdownFrontmatter {
  const match = FRONTMATTER.exec(content);
  if (!match) return { frontmatter: null, body: content };

  const frontmatter = match[1] ?? "";
  const firstLine = frontmatter
    .split(/\r?\n/)
    .find((line) => line.trim() && !line.trimStart().startsWith("#"));
  if (firstLine !== undefined && !YAML_KEY_LINE.test(firstLine)) {
    return { frontmatter: null, body: content };
  }

  return { frontmatter, body: content.slice(match[0].length) };
}
