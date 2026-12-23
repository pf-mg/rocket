#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const siteRoot = resolve(repoRoot, "apps", "site");
const distRoot = resolve(siteRoot, "dist");
const docsManifestPath = resolve(siteRoot, "src", "generated", "docs.json");
const docsImagesRoot = resolve(repoRoot, "docs", "usuario", "imagens");
const stylesPath = resolve(siteRoot, "src", "styles.css");
const scriptPath = resolve(siteRoot, "src", "site.js");
const logoLightPath = resolve(repoRoot, "apps", "app", "public", "rocket-mark.svg");
const logoDarkPath = resolve(repoRoot, "apps", "app", "public", "rocket-mark-dark.svg");
const repoSlug = process.env.GITHUB_REPOSITORY || "pf-mg/rocket";
const repoUrl = `https://github.com/${repoSlug}`;
const releasesUrl = `${repoUrl}/releases/latest`;
const issuesUrl = `${repoUrl}/issues`;
const contributorsGraphUrl = `${repoUrl}/graphs/contributors`;
const origin = (process.env.SITE_ORIGIN || "https://pf-mg.github.io").replace(/\/+$/, "");
const base = (() => {
  let value = process.env.SITE_BASE_PATH || "/rocket/";
  if (!value.startsWith("/")) value = `/${value}`;
  if (!value.endsWith("/")) value = `${value}/`;
  return value;
})();

if (!existsSync(docsManifestPath)) {
  console.error("user-docs: apps/site/src/generated/docs.json ausente. Rode \"pnpm docs:build\" primeiro.");
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(docsManifestPath, "utf8"));
const styles = readFileSync(stylesPath, "utf8");
const script = readFileSync(scriptPath, "utf8");

const UI = {
  "pt-BR": {
    docs: "Documentação",
    github: "GitHub",
    about: "Sobre",
    contact: "Contato",
    privacy: "Privacidade",
    searchPlaceholder: "Buscar na documentação…",
    home: "Início da documentação",
    allDocs: "Documentação do Rocket",
    allDocsDesc: "Guias por tarefa para configurar, usar e resolver problemas no Rocket. Todo o conteúdo também está disponível dentro do app, sem internet.",
    editPage: "Editar esta página no GitHub",
    previous: "Anterior",
    next: "Próximo",
    backToDocs: "Documentação",
    contributorsTitle: "Quem constrói o Rocket",
    contributorsDesc: "Contribuidores listados automaticamente a partir do histórico do GitHub.",
    seeAllContributors: "Ver todos os contribuidores no GitHub",
    footerDocs: "Documentação",
    footerGitHub: "Código no GitHub",
    footerIssues: "Issues",
    footerPrivacy: "Privacidade",
    footerContact: "Contato",
    footerLicense: "Licença MIT e licenças de terceiros",
    attribution: "Rocket é construído sobre o OpenWork (MIT).",
  },
  en: {
    docs: "Docs",
    github: "GitHub",
    about: "About",
    contact: "Contact",
    privacy: "Privacy",
    searchPlaceholder: "Search the docs…",
    home: "Docs home",
    allDocs: "Rocket documentation",
    allDocsDesc: "Task-based guides to configure, use, and troubleshoot Rocket. All content is also bundled inside the app for offline use.",
    editPage: "Edit this page on GitHub",
    previous: "Previous",
    next: "Next",
    backToDocs: "Docs",
    contributorsTitle: "People building Rocket",
    contributorsDesc: "Contributors listed automatically from GitHub history.",
    seeAllContributors: "See all contributors on GitHub",
    footerDocs: "Docs",
    footerGitHub: "Code on GitHub",
    footerIssues: "Issues",
    footerPrivacy: "Privacy",
    footerContact: "Contact",
    footerLicense: "MIT license and third-party licenses",
    attribution: "Rocket is built on OpenWork (MIT).",
  },
};

const DEFAULT_LOCALE = manifest.defaultLocale || "pt-BR";
const FALLBACK_LOCALE = manifest.fallbackLocale || "en";
const LOCALE_SWITCH_LABELS = {
  en: { flag: "\u{1F1EC}\u{1F1E7}", label: "English" },
  "pt-BR": { flag: "\u{1F1E7}\u{1F1F7}", label: "Português (BR)" },
};
function localeSwitchLabel(locale) {
  return LOCALE_SWITCH_LABELS[locale] ?? { flag: "", label: locale === DEFAULT_LOCALE ? "Português (BR)" : "English" };
}
function renderLocaleSwitch(locale) {
  const { flag, label } = localeSwitchLabel(locale);
  const flagHtml = flag ? `<span class="lang-flag" aria-hidden="true">${flag}</span> ` : "";
  return `${flagHtml}${label}`;
}
const LOCALE_PREFIX = Object.fromEntries(
  Object.keys(manifest.locales).map((locale) => [locale, locale === DEFAULT_LOCALE ? "" : `${locale}/`]),
);
function uiFor(locale) {
  return UI[locale] ?? UI[FALLBACK_LOCALE] ?? UI.en;
}
function alternateLocale(locale) {
  return locale === DEFAULT_LOCALE ? FALLBACK_LOCALE : DEFAULT_LOCALE;
}
const CONTRIBUTORS = await fetchContributors();

async function fetchContributors() {
  if (process.env.SITE_SKIP_CONTRIBUTORS === "1") return [];
  try {
    const response = await fetch(`https://api.github.com/repos/${repoSlug}/contributors?per_page=24`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "rocket-docs-builder",
        ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return [];
    const data = await response.json();
    if (!Array.isArray(data)) return [];
    return data
      .filter((item) => item && typeof item.login === "string" && item.type !== "Bot" && !item.login.endsWith("[bot]"))
      .slice(0, 24)
      .map((item) => ({
        login: item.login,
        avatarUrl: item.avatar_url,
        url: item.html_url,
        contributions: item.contributions,
      }));
  } catch {
    return [];
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function localePageUrl(locale, relativePath) {
  return `${base}${LOCALE_PREFIX[locale]}${relativePath}`;
}

function docSlugUrl(locale, slug) {
  return localePageUrl(locale, `${slug}/`);
}

function docsHomeUrl(locale) {
  return localePageUrl(locale, "docs/");
}

function landingUrl(locale) {
  return `${base}${LOCALE_PREFIX[locale] ?? ""}`;
}

function editUrl(locale, slug) {
  return `${repoUrl}/edit/main/docs/usuario/${locale}/${slug}.md`;
}

function rewriteDocLinks(html, locale) {
  return html
    .replace(/href="doc:([^"#]+)(#[^"]*)?"/g, (_match, slug, hash = "") => `href="${docSlugUrl(locale, slug)}${hash}"`)
    .replace(/href="(https?:\/\/[^"]+)"/g, 'href="$1" rel="noreferrer"');
}

function rewriteDocImages(html) {
  return html.replace(/(src=")((?:\.\.\/)*\/?imagens\/[^"]+)(")/g, (_match, prefix, src, suffix) => {
    const relative = src.replace(/^(?:\.\.\/)*\/?imagens\//, "");
    return `${prefix}${base}assets/imagens/${relative}${suffix}`;
  });
}

function collectReferencedDocImages() {
  const images = new Set(["app/resposta-com-arquivos.webp"]);
  for (const bundle of Object.values(manifest.locales)) {
    if (!bundle) continue;
    for (const article of bundle.articles) {
      for (const match of article.html.matchAll(/src="(?:\.\.\/)*\/?imagens\/([^"]+)"/g)) {
        images.add(match[1]);
      }
    }
  }
  return images;
}

function brandMark() {
  return `<picture><source srcset="${base}assets/rocket-mark-dark.svg" media="(prefers-color-scheme: dark)"><img class="brand-mark" src="${base}assets/rocket-mark.svg" alt="" width="26" height="26"></picture>`;
}

function renderHeader(locale, alternateHref, options = {}) {
  const ui = uiFor(locale);
  const otherLocale = alternateLocale(locale);
  const navLinks = [
    `<a href="${docsHomeUrl(locale)}">${ui.docs}</a>`,
    `<a class="hide-mobile" href="${repoUrl}" rel="noreferrer">${ui.github}</a>`,
    `<a class="hide-mobile" href="${localePageUrl(locale, locale === DEFAULT_LOCALE ? "privacidade/" : "privacy/")}">${ui.privacy}</a>`,
  ].join("");
  const search = options.search
    ? `<div class="search-box"><input type="search" data-site-search placeholder="${escapeHtml(ui.searchPlaceholder)}" aria-label="${escapeHtml(ui.searchPlaceholder)}" autocomplete="off"><div class="search-results" id="site-search-results"></div></div>`
    : "";
  return `<header class="site-header">
  <div class="container site-header-inner">
    <a class="brand" href="${landingUrl(locale)}">${brandMark()}<span>Rocket</span></a>
    <div class="header-nav">
      ${search}
      ${navLinks}
      <a class="lang-switch" href="${alternateHref}" hreflang="${otherLocale}">${renderLocaleSwitch(otherLocale)}</a>
    </div>
  </div>
</header>`;
}

function renderFooter(locale, alternateHref) {
  const ui = uiFor(locale);
  return `<footer class="site-footer">
  <div class="container footer-grid">
    <div>
      <strong>Rocket</strong> — ${escapeHtml(ui.attribution)}
      <div style="margin-top:6px">${ui.footerLicense}</div>
    </div>
    <div class="footer-links">
      <a href="${docsHomeUrl(locale)}">${ui.footerDocs}</a>
      <a href="${repoUrl}" rel="noreferrer">${ui.footerGitHub}</a>
      <a href="${issuesUrl}" rel="noreferrer">${ui.footerIssues}</a>
      <a href="${localePageUrl(locale, locale === DEFAULT_LOCALE ? "privacidade/" : "privacy/")}">${ui.footerPrivacy}</a>
      <a href="${localePageUrl(locale, locale === DEFAULT_LOCALE ? "contato/" : "contact/")}">${ui.footerContact}</a>
      <a href="${alternateHref}" hreflang="${alternateLocale(locale)}">${renderLocaleSwitch(alternateLocale(locale))}</a>
    </div>
  </div>
</footer>`;
}

function renderPage({ locale, title, documentTitle, description, body, alternateHref, canonicalPath, search = false }) {
  const fullTitle = documentTitle ?? (title ? `${title} — Rocket` : "Rocket");
  const canonical = `${origin}${base.replace(/\/$/, "")}/${canonicalPath.replace(/^\//, "")}`;
  return `<!doctype html>
<html lang="${locale}"${manifest.locales[locale]?.dir === "rtl" ? ' dir="rtl"' : ""} data-base="${escapeHtml(base)}" data-locale="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(fullTitle)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <link rel="icon" type="image/svg+xml" href="${base}assets/rocket-mark.svg">
  <link rel="alternate" hreflang="${alternateLocale(locale)}" href="${escapeHtml(alternateHref)}">
  <link rel="stylesheet" href="${base}assets/site.css">
</head>
<body>
${renderHeader(locale, alternateHref, { search })}
${body}
${renderFooter(locale, alternateHref)}
<script src="${base}assets/site.js" defer></script>
</body>
</html>
`;
}

function writePage(relativePath, html) {
  const target = resolve(distRoot, relativePath, "index.html");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html);
}

function renderContributors(locale) {
  const ui = uiFor(locale);
  if (CONTRIBUTORS.length === 0) {
    return `<section class="section"><div class="container"><div class="section-head"><h2>${ui.contributorsTitle}</h2><p>${ui.contributorsDesc}</p></div><p><a href="${contributorsGraphUrl}" rel="noreferrer">${ui.seeAllContributors}</a></p></div></section>`;
  }
  const items = CONTRIBUTORS.map((person) => `<a class="contributor" href="${escapeHtml(person.url)}" rel="noreferrer"><img src="${escapeHtml(person.avatarUrl)}" alt="" loading="lazy" width="26" height="26"><span>${escapeHtml(person.login)}</span></a>`).join("");
  return `<section class="section"><div class="container"><div class="section-head"><h2>${ui.contributorsTitle}</h2><p>${ui.contributorsDesc}</p></div><div class="contributors">${items}</div><p style="margin-top:16px"><a href="${contributorsGraphUrl}" rel="noreferrer">${ui.seeAllContributors}</a></p></div></section>`;
}

function renderLanding(locale) {
  const isEn = locale !== DEFAULT_LOCALE;
  const t = {
    eyebrow: isEn ? "Desktop app · local-first · open source" : "Aplicativo desktop · local-first · código aberto",
    title: isEn ? "Your computer, working for you." : "Seu computador, trabalhando para você.",
    lead: isEn
      ? "Rocket is an institutional desktop workspace for talking to AI models and running agent tasks with your files. Choose where inference runs: on your computer, on your institutional network, or in an external cloud only when policy allows."
      : "O Rocket é um espaço de trabalho desktop institucional para conversar com modelos de IA e executar tarefas com agentes usando os seus arquivos. Escolha onde a inferência acontece: no seu computador, na rede institucional ou, quando a política permitir, na nuvem externa.",
    download: isEn ? "Download for macOS" : "Baixar para macOS",
    downloadWindows: isEn ? "Download for Windows" : "Baixar para Windows",
    docs: isEn ? "Read the docs" : "Ler a documentação",
    note: isEn
      ? "Currently packaged for macOS Apple Silicon. Releases are published on GitHub."
      : "Pacote validado para macOS Apple Silicon. As versões são publicadas no GitHub Releases.",
    noteWindows: isEn
      ? "Installer for Windows x64 (MSI). Releases are published on GitHub."
      : "Instalador para Windows x64 (MSI). As versões são publicadas no GitHub Releases.",
    installLink: isEn
      ? "Installers are not signed yet — see how to install safely."
      : "Instaladores ainda sem assinatura — veja como instalar com segurança.",
    cardTitle: isEn ? "Get started in three steps" : "Comece em três passos",
    steps: isEn
      ? ["Choose a folder on your computer as a workspace.", "Configure Pleiades or a local model such as Ollama or LM Studio.", "Send your first task and review the files in the Files panel."]
      : ["Escolha uma pasta do seu computador como workspace.", "Configure o Pleiades ou um modelo local como Ollama ou LM Studio.", "Envie sua primeira tarefa e revise os arquivos no painel de Arquivos."],
    cardNote: isEn ? "Works offline with local models. The help center is bundled in the app." : "Funciona offline com modelos locais. A central de ajuda vem empacotada no app.",
    featuresTitle: isEn ? "What you can do" : "O que você pode fazer",
    featuresLead: isEn ? "A complete desktop harness, with local control and institutional integration." : "Um harness desktop completo, com controle local e integração institucional.",
    features: isEn
      ? [
          ["Pleiades, local, or cloud", "Connect to the institutional Pleiades server, local Ollama/LM Studio models, or compatible endpoints. See each model's origin."],
          ["Workspaces and sessions", "Organize files, conversations, and settings by workspace. Archive without deleting data."],
          ["Files and browser", "Review artifacts in the Files panel and let the agent browse pages with safety guards for institutional systems."],
          ["Supervised autonomy", "Choose supervised, semi-autonomous, or fully autonomous execution. Autonomy never expands blocked permissions."],
          ["Local workspace RAG", "Index PDF, DOCX, XLSX, PPTX, and SEI exports in a local database and see the sources used in answers."],
          ["Document templates and prompts", "Reuse prompt libraries and visual templates to generate PDF, HTML, or Markdown documents."],
        ]
      : [
          ["Pleiades, local ou nuvem", "Conecte ao servidor institucional Pleiades, a modelos locais Ollama/LM Studio ou a endpoints compatíveis. Veja a origem de cada modelo."],
          ["Workspaces e sessões", "Organize arquivos, conversas e configurações por workspace. Arquive sem apagar dados."],
          ["Arquivos e navegador", "Revise artefatos no painel de Arquivos e deixe o agente navegar com guardas de proteção para sistemas institucionais."],
          ["Autonomia supervisionada", "Escolha execução supervisionada, semiautônoma ou totalmente autônoma. A autonomia nunca amplia permissões bloqueadas."],
          ["RAG local do workspace", "Indexe PDF, DOCX, XLSX, PPTX e exportações do SEI em um banco local e veja as fontes usadas nas respostas."],
          ["Modelos de documentos e prompts", "Reutilize bibliotecas de prompts e modelos visuais para gerar documentos em PDF, HTML ou Markdown."],
        ],
    helpTitle: isEn ? "Help built into the app" : "Ajuda dentro do app",
    helpDesc: isEn
      ? "Rocket includes an offline help center with search, a guided first-run tour, and a quick-start checklist. The same content powers this public documentation."
      : "O Rocket inclui uma central de ajuda offline com busca, tour guiado no primeiro uso e checklist de primeiros passos. O mesmo conteúdo alimenta esta documentação pública.",
    helpDocs: isEn ? "Browse documentation" : "Explorar a documentação",
    showcaseAlt: isEn
      ? "Rocket window showing a conversation with the agent on the left and the workspace Files panel on the right"
      : "Janela do Rocket com uma conversa com o agente à esquerda e o painel de Arquivos do workspace à direita",
    showcaseCaption: isEn
      ? "A conversation with the agent, files from the workspace, and the result in a single window."
      : "Conversa com o agente, arquivos do workspace e o resultado na mesma janela.",
    aboutTitle: isEn ? "About" : "Sobre",
    contactTitle: isEn ? "Contact" : "Contato",
    privacyTitle: isEn ? "Privacy" : "Privacidade",
    institutional: isEn ? "Project" : "Projeto",
  };
  const featureCards = t.features.map(([title, body]) => `<article class="feature-card"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(body)}</p></article>`).join("");
  const steps = t.steps.map((step, index) => `<li><span class="step-number">${index + 1}</span><span>${escapeHtml(step)}</span></li>`).join("");
  const body = `<main>
  <section class="hero">
    <div class="container hero-grid">
      <div>
        <span class="eyebrow">${escapeHtml(t.eyebrow)}</span>
        <h1>${escapeHtml(t.title)}</h1>
        <p class="lead">${escapeHtml(t.lead)}</p>
        <div class="actions">
          <a class="button" data-download-primary href="${releasesUrl}" rel="noreferrer" data-windows-label="${escapeHtml(t.downloadWindows)}">${escapeHtml(t.download)}</a>
          <a class="button secondary" href="${docsHomeUrl(locale)}">${escapeHtml(t.docs)}</a>
        </div>
        <p class="hero-note" data-download-note data-windows-text="${escapeHtml(t.noteWindows)}">${escapeHtml(t.note)}</p>
        <p class="hero-note install-note"><a href="${docSlugUrl(locale, "instalar/visao-geral")}">${escapeHtml(t.installLink)}</a></p>
      </div>
      <div class="hero-card">
        ${brandMark()}
        <h2>${escapeHtml(t.cardTitle)}</h2>
        <ol class="step-list">${steps}</ol>
        <p class="hero-note">${escapeHtml(t.cardNote)}</p>
      </div>
    </div>
  </section>

  <section class="section showcase-section" style="padding-top:0">
    <div class="container">
      <figure class="showcase">
        <img src="${base}assets/imagens/app/resposta-com-arquivos.webp" alt="${escapeHtml(t.showcaseAlt)}" width="1600" height="1154" loading="lazy" decoding="async">
        <figcaption>${escapeHtml(t.showcaseCaption)}</figcaption>
      </figure>
    </div>
  </section>

  <section class="section">
    <div class="container">
      <div class="section-head"><h2>${escapeHtml(t.featuresTitle)}</h2><p>${escapeHtml(t.featuresLead)}</p></div>
      <div class="feature-grid">${featureCards}</div>
    </div>
  </section>

  <section class="section" style="padding-top:0">
    <div class="container">
      <div class="help-strip">
        <div>
          <h2>${escapeHtml(t.helpTitle)}</h2>
          <p>${escapeHtml(t.helpDesc)}</p>
        </div>
        <a class="button secondary" href="${docsHomeUrl(locale)}">${escapeHtml(t.helpDocs)}</a>
      </div>
    </div>
  </section>

  <section class="section" style="padding-top:0">
    <div class="container">
      <div class="section-head"><h2>${escapeHtml(t.institutional)}</h2></div>
      <div class="feature-grid">
        <a class="feature-card" style="text-decoration:none" href="${localePageUrl(locale, isEn ? "about/" : "sobre/")}"><h3>${escapeHtml(t.aboutTitle)}</h3><p>${isEn ? "What Rocket is and its open-source roots." : "O que é o Rocket e suas origens em código aberto."}</p></a>
        <a class="feature-card" style="text-decoration:none" href="${localePageUrl(locale, isEn ? "contact/" : "contato/")}"><h3>${escapeHtml(t.contactTitle)}</h3><p>${isEn ? "Report issues and send feedback without an account." : "Relate problemas e envie feedback sem conta."}</p></a>
        <a class="feature-card" style="text-decoration:none" href="${localePageUrl(locale, isEn ? "privacy/" : "privacidade/")}"><h3>${escapeHtml(t.privacyTitle)}</h3><p>${isEn ? "Local-first data, no new telemetry." : "Dados local-first e nenhuma telemetria nova."}</p></a>
      </div>
    </div>
  </section>
  ${renderContributors(locale)}
</main>`;
  return renderPage({
    locale,
    documentTitle: isEn
      ? "Rocket — Desktop AI app with local control"
      : "Rocket — App desktop de IA com controle local",
    description: isEn
      ? "Rocket is an institutional, local-first desktop workspace for AI agents, with Pleiades, local models, RAG, browser, and offline help."
      : "O Rocket é um espaço de trabalho desktop institucional e local-first para agentes de IA, com Pleiades, modelos locais, RAG, navegador e ajuda offline.",
    body,
    alternateHref: landingUrl(alternateLocale(locale)),
    canonicalPath: LOCALE_PREFIX[locale],
  });
}

function renderSidebar(locale, bundle, activeSlug) {
  const home = `<a class="${activeSlug ? "" : "active"}" href="${docsHomeUrl(locale)}">${escapeHtml(uiFor(locale).home)}</a>`;
  const groups = Object.entries(bundle.sections).map(([sectionId, title]) => {
    const articles = bundle.articles.filter((article) => article.section === sectionId);
    if (articles.length === 0) return "";
    const links = articles.map((article) => `<a class="${article.slug === activeSlug ? "active" : ""}" href="${docSlugUrl(locale, article.slug)}">${escapeHtml(article.title)}</a>`).join("");
    return `<div class="docs-nav-group"><div class="docs-nav-title">${escapeHtml(title)}</div>${links}</div>`;
  }).join("");
  return `<div class="docs-nav">${home}${groups}</div>`;
}

function renderDocsShell(locale, bundle, activeSlug, mainHtml, alternateHref, canonicalPath, title, description) {
  const ui = uiFor(locale);
  const sidebar = renderSidebar(locale, bundle, activeSlug);
  const sidebarBox = `<aside class="docs-sidebar" aria-label="${escapeHtml(locale === DEFAULT_LOCALE ? "Navegação da documentação" : "Docs navigation")}">${sidebar}</aside>`;
  const mobile = `<details class="docs-mobile-nav"><summary>${escapeHtml(locale === DEFAULT_LOCALE ? "Navegar na documentação" : "Browse docs")}</summary>${sidebar}</details>`;
  const body = `<main><div class="container docs-layout">${sidebarBox}<div class="min-width-0">${mobile}${mainHtml}</div></div></main>`;
  return renderPage({
    locale,
    title,
    description,
    body,
    alternateHref,
    canonicalPath,
    search: true,
  });
}

function renderDocsHome(locale, bundle) {
  const isEn = locale !== DEFAULT_LOCALE;
  const ui = uiFor(locale);
  const cards = Object.entries(bundle.sections).map(([sectionId, sectionTitle]) => {
    const articles = bundle.articles.filter((article) => article.section === sectionId);
    if (articles.length === 0) return "";
    const items = articles.map((article) => `<a class="feature-card" style="display:block;text-decoration:none" href="${docSlugUrl(locale, article.slug)}"><h3>${escapeHtml(article.title)}</h3><p>${escapeHtml(article.description)}</p></a>`).join("");
    return `<section style="margin-top:32px"><h2 style="font-size:20px;letter-spacing:-0.02em">${escapeHtml(sectionTitle)}</h2><div class="feature-grid" style="margin-top:14px">${items}</div></section>`;
  }).join("");
  const mainHtml = `<article class="article"><div class="article-body"><h1>${escapeHtml(ui.allDocs)}</h1><p>${escapeHtml(ui.allDocsDesc)}</p>${cards}</div></article>`;
  return renderDocsShell(
    locale,
    bundle,
    null,
    mainHtml,
    docsHomeUrl(alternateLocale(locale)),
    `${LOCALE_PREFIX[locale]}docs/`,
    ui.allDocs,
    ui.allDocsDesc,
  );
}

function renderDocArticle(locale, bundle, article, previous, next) {
  const ui = uiFor(locale);
  const html = rewriteDocImages(rewriteDocLinks(article.html, locale));
  const prevNext = `<div class="article-meta"><a href="${editUrl(locale, article.slug)}" rel="noreferrer">${escapeHtml(ui.editPage)}</a><div style="display:flex;gap:14px">${previous ? `<a href="${docSlugUrl(locale, previous.slug)}">← ${escapeHtml(previous.title)}</a>` : ""}${next ? `<a href="${docSlugUrl(locale, next.slug)}">${escapeHtml(next.title)} →</a>` : ""}</div></div>`;
  const mainHtml = `<article class="article"><a class="breadcrumb" href="${docsHomeUrl(locale)}">← ${escapeHtml(ui.backToDocs)}</a><div class="article-body">${html}</div>${prevNext}</article>`;
  return renderDocsShell(
    locale,
    bundle,
    article.slug,
    mainHtml,
    docSlugUrl(alternateLocale(locale), article.slug),
    `${LOCALE_PREFIX[locale]}${article.slug}/`,
    article.title,
    article.description,
  );
}

function renderStaticPage(locale, kind, title, bodyHtml) {
  const englishKind = kind === "about" ? "about" : kind === "contact" ? "contact" : "privacy";
  const portugueseKind = kind === "sobre" ? "sobre" : kind === "contato" ? "contato" : "privacidade";
  const isDefault = locale === DEFAULT_LOCALE;
  const alternatePath = isDefault ? `en/${englishKind}/` : `${portugueseKind}/`;
  const relPath = `${kind}/`;
  const body = `<main><div class="container" style="padding-top:48px;padding-bottom:48px"><div class="page-prose">${bodyHtml}</div></div></main>`;
  return renderPage({
    locale,
    title,
    description: title,
    body,
    alternateHref: `${base}${alternatePath}`,
    canonicalPath: `${LOCALE_PREFIX[locale]}${relPath}`,
  });
}

function renderInstitutionalPages(locale) {
  const isEn = locale !== DEFAULT_LOCALE;
  const pages = [];
  if (isEn) {
    pages.push({
      kind: "about",
      title: "About Rocket",
      body: `<h1>About Rocket</h1>
<p><strong>Rocket</strong> is an institutional, local-first desktop workspace for AI agents, built from the open-source core of <a href="https://github.com/different-ai/openwork" rel="noreferrer">OpenWork</a> with its own identity, Portuguese (Brazil) and English interface, and institutional integrations such as <a href="https://github.com/pf-mg/pleiades" rel="noreferrer">Pleiades</a>.</p>
<h2>Principles</h2>
<ul>
<li><strong>Local-first:</strong> conversations, files, settings, and indexes stay on your computer.</li>
<li><strong>Inference you can see:</strong> models are grouped by origin — on this computer, institutional network, or external cloud — and policy can block external cloud.</li>
<li><strong>No mandatory account:</strong> Rocket works without sign-in, including with local models and offline help.</li>
<li><strong>Small, reversible delta:</strong> Rocket keeps upstream attribution and licenses and adds product changes with clear purpose.</li>
</ul>
<h2>Open source</h2>
<p>Rocket preserves the MIT license of its base and third-party licenses. The source code and releases are on <a href="${repoUrl}" rel="noreferrer">GitHub</a>. Rocket is based on OpenWork (MIT); OpenWork and the OpenWork logo belong to their respective authors.</p>
`,
    });
    pages.push({
      kind: "contact",
      title: "Contact",
      body: `<h1>Contact</h1>
<p>Rocket does not require an account or a dedicated support mailbox. Choose the channel that fits your environment:</p>
<h2>Inside the app</h2>
<p>Open <strong>Help → Send feedback</strong>. The form shows exactly what technical information will be sent, and lets you copy or save the report for later — including when you are offline or when online sending is not configured.</p>
<h2>Public repository</h2>
<p>For bugs and feature requests, open an issue in the <a href="${issuesUrl}" rel="noreferrer">GitHub repository</a>. A GitHub account is required to open or comment on issues, but reading existing issues needs no account.</p>
<h2>Institutional users</h2>
<p>If you use Rocket through an institution, follow the support channel defined by your IT team for Pleiades credentials and network access.</p>`,
    });
    pages.push({
      kind: "privacy",
      title: "Privacy",
      body: `<h1>Privacy</h1>
<p>Rocket is designed to keep your work on your computer.</p>
<h2>Data stored locally</h2>
<p>Conversations, workspace files, settings, the local RAG index, and help progress are stored on your computer in your local profile and workspace. No account is required.</p>
<h2>Inference</h2>
<p>When you send a request, its content goes to the inference provider you selected — a local server, the institutional Pleiades server, or an external cloud provider when allowed by the configured inference policy. Rocket does not include a model server.</p>
<h2>Telemetry and feedback</h2>
<p>Rocket does not add new telemetry. Sending feedback is always explicit: the form previews the report before sending and includes only the message, optional contact, and the technical fields you choose (app version, locale, platform, OS, and online state). Keys, conversations, files, and prompts are not included automatically. You can copy or save the report instead of sending it.</p>
<h2>Public website</h2>
<p>This website is static. It has no analytics scripts of its own and loads no external fonts. Contributor names and avatars are read from the public GitHub API during the site build.</p>`,
    });
  } else {
    pages.push({
      kind: "sobre",
      title: "Sobre o Rocket",
      body: `<h1>Sobre o Rocket</h1>
<p>O <strong>Rocket</strong> é um espaço de trabalho desktop institucional e local-first para agentes de IA, construído a partir do núcleo aberto do <a href="https://github.com/different-ai/openwork" rel="noreferrer">OpenWork</a>, com identidade própria, interface em português do Brasil e inglês e integrações institucionais como o <a href="https://github.com/pf-mg/pleiades" rel="noreferrer">Pleiades</a>.</p>
<h2>Princípios</h2>
<ul>
<li><strong>Local-first:</strong> conversas, arquivos, configurações e índices ficam no seu computador.</li>
<li><strong>Inferência visível:</strong> os modelos aparecem agrupados por origem — neste computador, rede institucional ou nuvem externa — e a política de inferência pode bloquear a nuvem externa.</li>
<li><strong>Sem conta obrigatória:</strong> o Rocket funciona sem login, inclusive com modelos locais e com a ajuda offline.</li>
<li><strong>Delta pequeno e reversível:</strong> o Rocket preserva atribuições e licenças da base e adiciona mudanças de produto com propósito claro.</li>
</ul>
<h2>Código aberto</h2>
<p>O Rocket preserva a licença MIT de sua base e as licenças de terceiros. O código-fonte e as versões estão no <a href="${repoUrl}" rel="noreferrer">GitHub</a>. O Rocket é baseado no OpenWork (MIT); OpenWork e o logo do OpenWork pertencem aos seus respectivos autores.</p>`,
    });
    pages.push({
      kind: "contato",
      title: "Contato",
      body: `<h1>Contato</h1>
<p>O Rocket não exige conta nem mantém uma caixa de e-mail dedicada de suporte. Escolha o canal adequado ao seu ambiente:</p>
<h2>Dentro do aplicativo</h2>
<p>Abra <strong>Ajuda → Enviar feedback</strong>. O formulário mostra exatamente quais informações técnicas serão enviadas e permite copiar ou salvar o relatório para depois — inclusive sem internet ou quando o envio online ainda não estiver configurado.</p>
<h2>Repositório público</h2>
<p>Para relatar problemas e sugerir melhorias, abra uma issue no <a href="${issuesUrl}" rel="noreferrer">repositório do GitHub</a>. É necessária uma conta GitHub para abrir ou comentar issues, mas a leitura das issues existentes não exige conta.</p>
<h2>Usuários institucionais</h2>
<p>Se você usa o Rocket por meio de uma instituição, siga o canal de suporte definido pela equipe de TI para credenciais do Pleiades e acesso à rede.</p>`,
    });
    pages.push({
      kind: "privacidade",
      title: "Privacidade",
      body: `<h1>Privacidade</h1>
<p>O Rocket foi desenhado para manter o seu trabalho no seu computador.</p>
<h2>Dados armazenados localmente</h2>
<p>Conversas, arquivos do workspace, configurações, índice local de RAG e progresso da ajuda ficam armazenados no seu computador, no seu perfil local e no workspace. Não é necessária conta.</p>
<h2>Inferência</h2>
<p>Ao enviar um pedido, o conteúdo vai para o provedor escolhido — servidor local, servidor institucional Pleiades ou provedor de nuvem externa quando permitido pela política de inferência configurada. O Rocket não inclui um servidor de modelos.</p>
<h2>Telemetria e feedback</h2>
<p>O Rocket não adiciona nova telemetria. O envio de feedback é sempre explícito: o formulário mostra uma prévia do relatório antes do envio e inclui apenas a mensagem, o contato opcional e os campos técnicos escolhidos (versão do app, idioma, plataforma, sistema e estado da conexão). Chaves, conversas, arquivos e prompts não são incluídos automaticamente. Você pode copiar ou salvar o relatório em vez de enviar.</p>
<h2>Site público</h2>
<p>Este site é estático. Não possui scripts de analytics próprios nem carrega fontes externas. Nomes e avatares de contribuidores são lidos da API pública do GitHub durante o build do site.</p>`,
    });
  }
  return pages;
}

function buildSearchIndex(locale, bundle) {
  const ui = uiFor(locale);
  const entries = [
    {
      title: ui.allDocs,
      description: ui.allDocsDesc,
      url: docsHomeUrl(locale),
      text: `${ui.allDocs} ${ui.allDocsDesc}`,
    },
    ...bundle.articles.map((article) => ({
      title: article.title,
      description: article.description,
      url: docSlugUrl(locale, article.slug),
      text: article.searchText,
    })),
  ];
  return JSON.stringify(entries);
}

function safeWrite(relativePath, content) {
  const target = resolve(distRoot, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

rmSync(distRoot, { recursive: true, force: true });
mkdirSync(resolve(distRoot, "assets"), { recursive: true });
safeWrite("assets/site.css", styles);
safeWrite("assets/site.js", script);
safeWrite(".nojekyll", "");
if (existsSync(logoLightPath)) copyFileSync(logoLightPath, resolve(distRoot, "assets", "rocket-mark.svg"));
if (existsSync(logoDarkPath)) copyFileSync(logoDarkPath, resolve(distRoot, "assets", "rocket-mark-dark.svg"));
for (const relativeImage of collectReferencedDocImages()) {
  const source = resolve(docsImagesRoot, relativeImage);
  if (!existsSync(source)) throw new Error(`imagem referenciada ausente: docs/usuario/imagens/${relativeImage}`);
  const target = resolve(distRoot, "assets", "imagens", relativeImage);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
}

for (const locale of Object.keys(manifest.locales)) {
  const bundle = manifest.locales[locale];
  if (!bundle) throw new Error(`locale ausente no manifesto: ${locale}`);
  const prefix = LOCALE_PREFIX[locale];
  writePage(prefix || ".", renderLanding(locale));
  writePage(`${prefix}docs`, renderDocsHome(locale, bundle));
  bundle.articles.forEach((article, index) => {
    const previous = bundle.articles[index - 1] ?? null;
    const next = bundle.articles[index + 1] ?? null;
    writePage(`${prefix}${article.slug}`, renderDocArticle(locale, bundle, article, previous, next));
  });
  for (const page of renderInstitutionalPages(locale)) {
    writePage(`${prefix}${page.kind}`, renderStaticPage(locale, page.kind, page.title, page.body));
  }
  safeWrite(`assets/search-${locale}.json`, buildSearchIndex(locale, bundle));
}

console.log(`user-docs: site gerado em apps/site/dist (base ${base}, ${CONTRIBUTORS.length} contribuidores)`);
