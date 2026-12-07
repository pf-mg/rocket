const HTML_ESCAPE: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPE[character] ?? character);
}

function safeHref(value: string): string | null {
  const href = value.trim();
  if (!href) return null;
  if (href.startsWith("#")) return href;
  if (href.startsWith("//")) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return null;
  if (href.includes("\\")) return null;
  return href;
}

function inlineMarkdown(value: string): string {
  let text = escapeHtml(value);

  const codeSpans: string[] = [];
  text = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    const index = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${index}\u0000`;
  });

  text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_match, label: string, href: string) => {
    const safe = safeHref(href);
    return safe ? `<a href="${safe}">${label}</a>` : label;
  });

  text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^_])_([^_\n]+)_/g, "$1<em>$2</em>");

  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => codeSpans[Number(index)] ?? "");
  return text.replace(/\n/g, "<br>");
}

function isTableSeparator(line: string): boolean {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
  return cells.length > 0 && cells.every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell));
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function renderTable(lines: string[]): string {
  const [headerLine, separatorLine, ...bodyLines] = lines;
  if (!headerLine || !separatorLine) return "";
  const headers = splitTableRow(headerLine);
  const alignments = splitTableRow(separatorLine).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
  const cells = (line: string) => splitTableRow(line).map((cell, index) => {
    const alignment = alignments[index] ?? "left";
    return `<td style="text-align:${alignment}">${inlineMarkdown(cell)}</td>`;
  }).join("");
  return [
    "<table class=\"ow-markdown-table\">",
    "<thead><tr>",
    headers.map((cell, index) => {
      const alignment = alignments[index] ?? "left";
      return `<th style="text-align:${alignment}">${inlineMarkdown(cell)}</th>`;
    }).join(""),
    "</tr></thead>",
    bodyLines.length ? `<tbody>${bodyLines.map((line) => `<tr>${cells(line)}</tr>`).join("")}</tbody>` : "",
    "</table>",
  ].join("");
}

/**
 * Small, dependency-free Markdown subset for template slots. It intentionally
 * accepts less than CommonMark: headings, paragraphs, lists, blockquotes,
 * fenced code, tables, strong/emphasis, inline code, and safe links.
 */
export function renderMarkdown(input: string): string {
  const lines = String(input ?? "").replace(/\r\n?/g, "\n").split("\n");
  const output: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const fence = /^```([A-Za-z0-9_-]*)\s*$/.exec(line);
    if (fence) {
      const language = fence[1] ?? "";
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index] ?? "")) {
        code.push(lines[index] ?? "");
        index += 1;
      }
      index += 1;
      const className = language ? ` class="language-${escapeHtml(language)}"` : "";
      output.push(`<pre><code${className}>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      output.push(`<h${level}>${inlineMarkdown(heading[2] ?? "")}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      output.push("<hr>");
      index += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index] ?? "")) {
        quote.push((lines[index] ?? "").replace(/^\s*>\s?/, ""));
        index += 1;
      }
      output.push(`<blockquote>${renderMarkdown(quote.join("\n"))}</blockquote>`);
      continue;
    }

    if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1] ?? "")) {
      const tableLines: string[] = [line, lines[index + 1] ?? ""];
      index += 2;
      while (index < lines.length && (lines[index] ?? "").includes("|") && (lines[index] ?? "").trim()) {
        tableLines.push(lines[index] ?? "");
        index += 1;
      }
      output.push(renderTable(tableLines));
      continue;
    }

    const listMatch = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1] ?? "");
      const items: string[] = [];
      while (index < lines.length) {
        const match = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[index] ?? "");
        if (!match || /^\d/.test(match[1] ?? "") !== ordered) break;
        items.push(`<li>${inlineMarkdown(match[2] ?? "")}</li>`);
        index += 1;
      }
      output.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      continue;
    }

    const paragraph: string[] = [line];
    index += 1;
    while (index < lines.length) {
      const next = lines[index] ?? "";
      if (!next.trim()) break;
      if (/^```/.test(next)) break;
      if (/^#{1,6}\s+/.test(next)) break;
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(next)) break;
      if (/^\s*>\s?/.test(next)) break;
      if (/^\s*([-*+]|\d+[.)])\s+/.test(next)) break;
      if (next.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1] ?? "")) break;
      paragraph.push(next);
      index += 1;
    }
    output.push(`<p>${inlineMarkdown(paragraph.join("\n"))}</p>`);
  }

  return output.join("\n");
}
