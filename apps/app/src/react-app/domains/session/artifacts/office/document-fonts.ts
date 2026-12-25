/**
 * Word stores its usual bullets as private-use characters of the Symbol and
 * Wingdings fonts, which render as empty boxes when those fonts are missing or
 * not symbol-encoded. These are the ones Word's own list gallery uses.
 */
const SYMBOL_CHARACTERS: Record<string, string> = {
  "\uf0b7": "•",
  "\uf0a7": "▪",
  "\uf0a8": "◻",
  "\uf0d8": "➢",
  "\uf0e0": "→",
  "\uf0fc": "✓",
  "\uf0fe": "☑",
  "\uf06f": "□",
  "\uf071": "❑",
  "\uf076": "❖",
};

export function replaceSymbolCharacters(text: string) {
  return text.replace(/[\uf000-\uf0ff]/g, (character) => SYMBOL_CHARACTERS[character] ?? character);
}

const SANS = ["Carlito", "Helvetica Neue", "Arial"];
const SERIF = ["Caladea", "Times New Roman"];
const OFFICE_FONTS: Record<string, string[]> = {
  Aptos: SANS,
  "Aptos Display": SANS,
  Calibri: SANS,
  "Calibri Light": SANS,
  "Segoe UI": SANS,
  Cambria: SERIF,
};

/** Office fonts are often not installed; without this the browser falls back to Times. */
export function officeFontFaces() {
  return Object.entries(OFFICE_FONTS).flatMap(([family, substitutes]) => {
    const names = [family, ...substitutes];
    return [
      `@font-face{font-family:"${family}";font-weight:400;src:${names.map((name) => `local("${name}")`).join(",")}}`,
      `@font-face{font-family:"${family}";font-weight:700;src:${names.map((name) => `local("${name} Bold")`).join(",")}}`,
    ];
  }).join("\n");
}
