#!/usr/bin/env node
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const docsRoot = resolve(repoRoot, "docs", "usuario");
const appOutput = resolve(repoRoot, "apps", "app", "src", "generated", "help-docs.json");
const siteOutput = resolve(repoRoot, "apps", "site", "src", "generated", "docs.json");
const checkMode = process.argv.includes("--check");

const requireFromApp = createRequire(resolve(repoRoot, "apps", "app", "package.json"));
const { marked } = requireFromApp("marked");

const localesConfigPath = resolve(docsRoot, "locales.json");
if (!existsSync(localesConfigPath)) {
  throw new Error("docs/usuario/locales.json ausente");
}
const localeConfig = JSON.parse(readFileSync(localesConfigPath, "utf8"));
const DEFAULT_LOCALE = localeConfig.defaultLocale || "pt-BR";
const FALLBACK_LOCALE = localeConfig.fallbackLocale || "en";
const LOCALES = (localeConfig.locales || [])
  .filter((locale) => locale.enabled === true)
  .map((locale) => ({
    id: locale.id,
    label: locale.label,
    shortLabel: locale.shortLabel,
    dir: locale.dir === "rtl" ? "rtl" : "ltr",
    sections: locale.sections ?? {},
  }));

function fail(message) {
  console.error(`user-docs: ${message}`);
  process.exitCode = 1;
}

const CALLOUT_LABELS = {
  "pt-BR": { note: "Nota", tip: "Dica", important: "Importante", warning: "Aviso", caution: "Atenção" },
  en: { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" },
};

function parseFrontmatter(source, file) {
  if (!source.startsWith("---\n")) {
    throw new Error(`${file}: frontmatter ausente`);
  }
  const end = source.indexOf("\n---", 4);
  if (end < 0) {
    throw new Error(`${file}: frontmatter sem fechamento`);
  }
  const raw = source.slice(4, end).trim();
  const body = source.slice(end + 4).replace(/^\s*\n/, "");
  const data = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon < 0) throw new Error(`${file}: linha inválida no frontmatter: ${trimmed}`);
    const key = trimmed.slice(0, colon).trim();
    const value = trimmed.slice(colon + 1).trim();
    if (key === "order") {
      const order = Number.parseInt(value, 10);
      if (!Number.isFinite(order)) throw new Error(`${file}: order inválido`);
      data.order = order;
    } else if (key === "tags") {
      data.tags = value.split(",").map((tag) => tag.trim()).filter(Boolean);
    } else {
      data[key] = value;
    }
  }
  for (const required of ["title", "description"]) {
    if (!data[required]) throw new Error(`${file}: campo obrigatório ausente: ${required}`);
  }
  return { data: { ...data, order: data.order ?? 999, tags: data.tags ?? [] }, body };
}

function walkMarkdown(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith("_")) continue;
    const full = resolve(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) files.push(...walkMarkdown(full));
    else if (entry.endsWith(".md")) files.push(full);
  }
  return files.sort();
}

function slugForFile(file, localeDir) {
  return relative(localeDir, file).split(sep).join("/").replace(/\.md$/, "");
}

function validateDocLinks(html, slug, knownSlugs, file) {
  const links = [...html.matchAll(/href="doc:([^"#]+)(#[^"]*)?"/g)].map((match) => match[1]);
  for (const target of links) {
    if (!knownSlugs.has(target)) {
      throw new Error(`${file}: link interno aponta para artigo inexistente: doc:${target}`);
    }
  }
  const imageRefs = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((match) => match[1]);
  for (const src of imageRefs) {
    if (/^https?:/.test(src)) continue;
    const imagePath = resolve(docsRoot, "imagens", src.replace(/^\/?imagens\//, ""));
    if (!existsSync(imagePath)) {
      throw new Error(`${file}: imagem não encontrada em docs/usuario/imagens: ${src}`);
    }
  }
  return links;
}

function renderMarkdown(body, localeId) {
  let html = marked.parse(body, { gfm: true, breaks: false }).trim();
  html = html.replace(/<!--[\s\S]*?-->/g, "");
  const labels = CALLOUT_LABELS[localeId] ?? CALLOUT_LABELS.en;
  html = html.replace(/<blockquote>([\s\S]*?)<\/blockquote>/g, (match, inner) => {
    const marker = inner.match(/^\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);
    if (!marker) return match;
    const type = marker[1].toLowerCase();
    const content = inner
      .replace(/^\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i, "<p>")
      .replace(/<p>\s*<\/p>/g, "")
      .trim();
    const title = labels[type] ?? labels.note;
    return `<blockquote class="callout callout-${type}"><p class="callout-title"><strong>${title}</strong></p>${content}</blockquote>`;
  });
  return html;
}

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function rewriteDocLinks(html, resolveDocUrl) {
  return html.replace(/href="doc:([^"#]+)(#[^"]*)?"/g, (_match, slug, hash = "") => {
    return `href="${resolveDocUrl(slug)}${hash}"`;
  });
}

function rewriteAppImages(html) {
  return html.replace(/(src=")(\/?imagens\/[^"]+)(")/g, (_match, prefix, src, suffix) => {
    return `${prefix}help-imagens/${src.replace(/^\/?imagens\//, "")}${suffix}`;
  });
}

function build() {
  const knownSlugsByLocale = new Map();
  const parsedByLocale = new Map();

  for (const locale of LOCALES) {
    const localeDir = resolve(docsRoot, locale.id);
    if (!existsSync(localeDir)) {
      throw new Error(`diretório de idioma ausente: docs/usuario/${locale.id}`);
    }
    const docs = [];
    for (const file of walkMarkdown(localeDir)) {
      const source = readFileSync(file, "utf8");
      const { data, body } = parseFrontmatter(source, relative(repoRoot, file));
      const slug = slugForFile(file, localeDir);
      const section = slug.split("/")[0];
      if (!locale.sections[section]) {
        throw new Error(`${relative(repoRoot, file)}: seção desconhecida "${section}"`);
      }
      docs.push({
        slug,
        section,
        file: relative(repoRoot, file),
        title: data.title,
        description: data.description,
        order: data.order,
        tags: data.tags,
        body,
      });
    }
    knownSlugsByLocale.set(locale.id, new Set(docs.map((doc) => doc.slug)));
    parsedByLocale.set(locale.id, docs);
  }

  const reference = [...knownSlugsByLocale.get(DEFAULT_LOCALE)].sort();
  for (const locale of LOCALES) {
    if (locale.id === DEFAULT_LOCALE) continue;
    const slugs = [...knownSlugsByLocale.get(locale.id)].sort();
    const missing = reference.filter((slug) => !slugs.includes(slug));
    const extra = slugs.filter((slug) => !reference.includes(slug));
    if (missing.length || extra.length) {
      throw new Error(
        `paridade de artigos quebrada em ${locale.id}: faltando [${missing.join(", ")}], sobrando [${extra.join(", ")}]`,
      );
    }
  }

  const appLocales = {};
  const siteLocales = {};

  for (const locale of LOCALES) {
    const known = knownSlugsByLocale.get(locale.id);
    const docs = parsedByLocale.get(locale.id).map((doc) => {
      const html = renderMarkdown(doc.body, locale.id);
      validateDocLinks(html, doc.slug, known, doc.file);
      const appHtml = rewriteAppImages(rewriteDocLinks(html, (slug) => `/help/${slug}`));
      return {
        slug: doc.slug,
        section: doc.section,
        title: doc.title,
        description: doc.description,
        order: doc.order,
        tags: doc.tags,
        html: appHtml,
        siteHtml: html,
        searchText: `${doc.title} ${doc.description} ${doc.tags.join(" ")} ${htmlToText(html)}`.replace(/\s+/g, " ").trim(),
      };
    });
    docs.sort((a, b) => {
      const aSectionIndex = Object.keys(locale.sections).indexOf(a.section);
      const bSectionIndex = Object.keys(locale.sections).indexOf(b.section);
      return aSectionIndex - bSectionIndex || a.order - b.order || a.title.localeCompare(b.title);
    });
    appLocales[locale.id] = {
      label: locale.label,
      shortLabel: locale.shortLabel,
      dir: locale.dir,
      sections: locale.sections,
      articles: docs,
    };
    siteLocales[locale.id] = {
      label: locale.label,
      shortLabel: locale.shortLabel,
      dir: locale.dir,
      sections: locale.sections,
      articles: docs.map(({ siteHtml, searchText, ...rest }) => ({
        ...rest,
        html: siteHtml,
        searchText,
      })),
    };
  }

  const appManifest = JSON.stringify({ version: 1, defaultLocale: DEFAULT_LOCALE, fallbackLocale: FALLBACK_LOCALE, locales: appLocales }, null, 2) + "\n";
  const siteManifest = JSON.stringify({ version: 1, defaultLocale: DEFAULT_LOCALE, fallbackLocale: FALLBACK_LOCALE, locales: siteLocales }, null, 2) + "\n";

  return { appManifest, siteManifest };
}

function writeOrCheck(file, content) {
  const current = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (checkMode) {
    if (current !== content) {
      console.error(`user-docs: ${relative(repoRoot, file)} está desatualizado. Rode "pnpm docs:build".`);
      process.exitCode = 1;
    }
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

try {
  const { appManifest, siteManifest } = build();
  writeOrCheck(appOutput, appManifest);
  writeOrCheck(siteOutput, siteManifest);
  if (!process.exitCode) {
    console.log(`user-docs: ${appManifest.length} bytes no app e ${siteManifest.length} bytes no site`);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
