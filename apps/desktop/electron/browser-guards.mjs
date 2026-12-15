// Defense in depth for agent-driven tabs on systems with destructive controls.
// Rules are grouped per site (domain pattern, page path, action parameter,
// blocked actions and labels). The built-in profile covers SEI on configured hosts;
// the person edits browser-guards.json under the app's userData directory (or
// OPENWORK_BROWSER_GUARDS_FILE) in Settings or directly on disk. When the file
// exists it is authoritative: what is in it is the whole rule set, and the
// missing file means built-in defaults.
//
// Configuration is app-owned, never read from a workspace, so a workspace or
// page cannot weaken the guards.
import { readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const MAX_SITES = 50;
const MAX_LIST = 200;
const MAX_PATTERN = 200;
const MAX_MESSAGE = 2000;

const SEI_MUTATING_ACTIONS = [
  "documento_alterar*",
  "documento_excluir*",
  "documento_assinar*",
  "documento_tramitar*",
  "documento_cancelar*",
  "procedimento_concluir*",
];
const SEI_OFF_LIMITS_ACTIONS = ["usuario_configurar", "usuario_alterar", "infra_configurar"];
const SEI_BLOCKED_TERMS = [
  "salvar", "atualizar", "assinar", "concluir", "tramitar",
  "cancelar", "excluir", "alterar", "configurar", "configurações",
];

export const DEFAULT_BROWSER_GUARD_CONFIG = Object.freeze({
  version: 1,
  sites: [
    Object.freeze({
      id: "sei",
      domains: Object.freeze(["sei5.example.test", "sei*.example.test"]),
      navigation: Object.freeze({
        path: "/sei/controlador.php",
        actionParam: "acao",
        blockedActionPatterns: Object.freeze([...SEI_MUTATING_ACTIONS]),
        offLimitsPatterns: Object.freeze([...SEI_OFF_LIMITS_ACTIONS]),
        mutatingMessage: "Blocked the SEI action \"{action}\": this agent may only consult and generate PDFs on SEI, not change records.",
        offLimitsMessage: "Blocked the SEI settings page \"{action}\": this agent may only consult and generate PDFs on SEI.",
        clickBlockedMessage: "This control opens the SEI action \"{action}\", which changes records. This agent may only consult and generate PDFs on SEI. Nothing was clicked.",
      }),
      labels: Object.freeze({
        blockedTerms: Object.freeze([...SEI_BLOCKED_TERMS]),
        message: "This control is related to \"{term}\" on SEI, which changes records. This agent may only consult and generate PDFs on SEI. Nothing was clicked.",
      }),
      hints: Object.freeze([
        Object.freeze({
          code: "sei_process_not_shared",
          when: Object.freeze({
            titlePrefix: "SEI -",
            selector: "a.infraArvoreNo span, a[target=\"ifrConteudoVisualizacao\"] span",
            color: "rgb(204, 158, 128)",
          }),
          message: "SEI shows this process as not shared with the current user: the document labels in the tree render in rgb(204, 158, 128) and their links are inert. Record PROCESSO_NAO_COMPARTILHADO and continue to the next document. Do not click the tree, search for the same document again, or open menus.",
        }),
      ]),
    }),
  ],
});

const DEFAULT_MUTATING_MESSAGE = "Blocked the action \"{action}\" on {host}: this agent may only consult and generate PDFs, not change records.";
const DEFAULT_OFF_LIMITS_MESSAGE = "Blocked the page \"{action}\" on {host}: this agent may only consult and generate PDFs.";
const DEFAULT_CLICK_NAVIGATION_MESSAGE = "This control opens the blocked action \"{action}\". Nothing was clicked.";
const DEFAULT_LABEL_MESSAGE = "This control is related to \"{term}\", which changes records. Nothing was clicked.";

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUrl(value) {
  try {
    return new URL(String(value ?? ""));
  } catch {
    return null;
  }
}

function normalizeUnicode(value) {
  return String(value ?? "").normalize("NFC");
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function globRegex(pattern) {
  const source = pattern.split("*").map(escapeRegex).join(".*");
  return new RegExp(`^${source}$`, "i");
}

function domainRegex(pattern) {
  return new RegExp(`^${pattern.toLowerCase().split("*").map(escapeRegex).join(".*")}$`, "i");
}

function compileLabelRegex(terms) {
  if (!terms.length) return null;
  const alternatives = [...terms]
    .map((term) => normalizeUnicode(term))
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join("|");
  return new RegExp(`(^|[^\\p{L}\\p{N}])(${alternatives})(?=$|[^\\p{L}\\p{N}])`, "iu");
}

function formatMessage(template, values) {
  return String(template ?? "").replace(/\{(action|term|host)\}/g, (_match, key) => String(values[key] ?? ""));
}

function requireString(value, label, { maxLength = MAX_PATTERN, required = true } = {}) {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string") throw new Error(`${label} must be a string.`);
  const trimmed = value.trim();
  if (!trimmed && required) throw new Error(`${label} is required.`);
  if (trimmed.length > maxLength) throw new Error(`${label} is too long.`);
  return trimmed || undefined;
}

function stringList(value, label, { maxItems = MAX_LIST, maxLength = MAX_PATTERN } = {}) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${label} must be a list.`);
  if (value.length > maxItems) throw new Error(`${label} has too many entries.`);
  const result = [];
  for (const entry of value) {
    const clean = requireString(entry, `${label} entry`, { maxLength });
    if (clean && !result.includes(clean)) result.push(clean);
  }
  return result;
}

function normalizeHint(raw, index) {
  if (!isRecord(raw)) throw new Error(`hints[${index}] must be an object.`);
  const code = requireString(raw.code, `hints[${index}].code`, { maxLength: 80 });
  if (!/^[a-z][a-z0-9_]{1,79}$/.test(code)) throw new Error(`hints[${index}].code must be a short lowercase identifier.`);
  const message = requireString(raw.message, `hints[${index}].message`, { maxLength: MAX_MESSAGE });
  const when = raw.when;
  if (!isRecord(when)) throw new Error(`hints[${index}].when must be an object.`);
  const selector = requireString(when.selector, `hints[${index}].when.selector`, { maxLength: 500 });
  const color = requireString(when.color, `hints[${index}].when.color`, { maxLength: 100 });
  const titlePrefix = requireString(when.titlePrefix, `hints[${index}].when.titlePrefix`, { maxLength: 200, required: false });
  return { code, message, when: { selector, color, ...(titlePrefix ? { titlePrefix } : {}) } };
}

function normalizeSite(raw, index) {
  if (!isRecord(raw)) throw new Error(`sites[${index}] must be an object.`);
  const id = requireString(raw.id, `sites[${index}].id`, { maxLength: 80 });
  if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new Error(`sites[${index}].id contains invalid characters.`);
  const domains = stringList(raw.domains, `sites[${index}].domains`, { maxItems: 30, maxLength: 253 }).map((domain) => domain.toLowerCase());
  if (!domains.length) throw new Error(`sites[${index}].domains must list at least one domain pattern.`);
  for (const domain of domains) {
    if (!/^[\p{L}\p{N}*.-]+$/u.test(domain) || domain.includes("..")) {
      throw new Error(`sites[${index}].domains has an invalid pattern: ${domain}`);
    }
  }
  if (!isRecord(raw.navigation)) throw new Error(`sites[${index}].navigation must be an object.`);
  const navigationPath = requireString(raw.navigation.path, `sites[${index}].navigation.path`, { maxLength: 500 });
  if (!navigationPath.startsWith("/")) throw new Error(`sites[${index}].navigation.path must start with /.`);
  const actionParam = requireString(raw.navigation.actionParam, `sites[${index}].navigation.actionParam`, { maxLength: 100 });
  const blockedActionPatterns = stringList(raw.navigation.blockedActionPatterns, `sites[${index}].navigation.blockedActionPatterns`);
  const offLimitsPatterns = stringList(raw.navigation.offLimitsPatterns, `sites[${index}].navigation.offLimitsPatterns`);
  if (!blockedActionPatterns.length && !offLimitsPatterns.length) {
    throw new Error(`sites[${index}].navigation must block at least one action pattern.`);
  }
  const navigation = {
    path: navigationPath,
    actionParam,
    blockedActionPatterns,
    offLimitsPatterns,
    ...(raw.navigation.mutatingMessage !== undefined ? { mutatingMessage: requireString(raw.navigation.mutatingMessage, `sites[${index}].navigation.mutatingMessage`, { maxLength: MAX_MESSAGE }) } : {}),
    ...(raw.navigation.offLimitsMessage !== undefined ? { offLimitsMessage: requireString(raw.navigation.offLimitsMessage, `sites[${index}].navigation.offLimitsMessage`, { maxLength: MAX_MESSAGE }) } : {}),
    ...(raw.navigation.clickBlockedMessage !== undefined ? { clickBlockedMessage: requireString(raw.navigation.clickBlockedMessage, `sites[${index}].navigation.clickBlockedMessage`, { maxLength: MAX_MESSAGE }) } : {}),
  };
  let labels = { blockedTerms: [] };
  if (raw.labels !== undefined) {
    if (!isRecord(raw.labels)) throw new Error(`sites[${index}].labels must be an object.`);
    labels = {
      blockedTerms: stringList(raw.labels.blockedTerms, `sites[${index}].labels.blockedTerms`, { maxLength: 80 }),
      ...(raw.labels.message !== undefined ? { message: requireString(raw.labels.message, `sites[${index}].labels.message`, { maxLength: MAX_MESSAGE }) } : {}),
    };
  }
  if (raw.hints !== undefined && !Array.isArray(raw.hints)) throw new Error(`sites[${index}].hints must be a list.`);
  const hints = (raw.hints ?? []).slice(0, 20).map(normalizeHint);
  if ((raw.hints ?? []).length > 20) throw new Error(`sites[${index}].hints has too many entries.`);
  return { id, domains, navigation, labels, hints };
}

/**
 * Validate a complete browser guard configuration. The result is the whole
 * rule set: callers edit the file as a full document, so no profiles are
 * merged or inherited silently.
 * @param {unknown} rawInput
 */
export function normalizeBrowserGuardConfig(rawInput) {
  if (!isRecord(rawInput)) throw new Error("The browser guards config must be an object.");
  const input = /** @type {Record<string, any>} */ (rawInput);
  if (input.version !== undefined && input.version !== 1) throw new Error("Unsupported browser guards config version.");
  if (!Array.isArray(input.sites)) throw new Error("browser guards sites must be a list.");
  if (input.sites.length > MAX_SITES) throw new Error("Too many browser guard sites.");
  const sites = input.sites.map(normalizeSite);
  const ids = new Set();
  for (const site of sites) {
    if (ids.has(site.id)) throw new Error(`Duplicate site id: ${site.id}`);
    ids.add(site.id);
  }
  return { version: 1, sites };
}

function compileSite(site) {
  return {
    id: site.id,
    domainMatchers: site.domains.map(domainRegex),
    path: site.navigation.path,
    actionParam: site.navigation.actionParam,
    mutatingMatchers: site.navigation.blockedActionPatterns.map(globRegex),
    offLimitsMatchers: site.navigation.offLimitsPatterns.map(globRegex),
    mutatingMessage: site.navigation.mutatingMessage || DEFAULT_MUTATING_MESSAGE,
    offLimitsMessage: site.navigation.offLimitsMessage || DEFAULT_OFF_LIMITS_MESSAGE,
    clickBlockedMessage: site.navigation.clickBlockedMessage || DEFAULT_CLICK_NAVIGATION_MESSAGE,
    labelMatcher: compileLabelRegex(site.labels?.blockedTerms ?? []),
    labelMessage: site.labels?.message || DEFAULT_LABEL_MESSAGE,
    hints: site.hints ?? [],
  };
}

/**
 * Build the guard API from a configuration (defaults when omitted).
 * @param {any} [configInput]
 */
export function createBrowserGuards(configInput = DEFAULT_BROWSER_GUARD_CONFIG) {
  const normalized = normalizeBrowserGuardConfig(configInput);
  const sites = normalized.sites.map(compileSite);
  const matchingSites = (url) => sites.filter((site) => site.domainMatchers.some((matcher) => matcher.test(url.hostname)) && url.pathname === site.path);

  /** The blocked action in a URL, or null when the URL is allowed. */
  function blockedNavigation(value) {
    const url = parseUrl(value);
    if (!url) return null;
    for (const site of matchingSites(url)) {
      const action = (url.searchParams.get(site.actionParam) || "").trim();
      if (!action) continue;
      const mutating = site.mutatingMatchers.some((matcher) => matcher.test(action));
      const offLimits = !mutating && site.offLimitsMatchers.some((matcher) => matcher.test(action));
      if (!mutating && !offLimits) continue;
      return {
        code: "protected_action",
        action,
        url: url.href,
        siteId: site.id,
        message: formatMessage(mutating ? site.mutatingMessage : site.offLimitsMessage, { action, host: url.hostname }),
      };
    }
    return null;
  }

  /** The destructive term named by a control's label, title, alt or value, if any. */
  function dangerousControlLabel(value, pageUrl) {
    const label = normalizeUnicode(value).trim();
    if (!label) return null;
    const page = parseUrl(pageUrl);
    if (!page) return null;
    for (const site of matchingSites(page)) {
      if (!site.labelMatcher) continue;
      const match = label.match(site.labelMatcher);
      if (match) return { term: match[2].toLowerCase(), site };
    }
    return null;
  }

  /**
   * Decide whether a click would operate a destructive control. `target`
   * describes the clicked element and its closest actionable ancestor:
   * `pageUrl` is the document that owns it, `label` joins title/alt/aria-label/
   * text, and `href` is the link or form action if any.
   * @param {{ pageUrl?: string, label?: string, href?: string | null } | null | undefined} target
   */
  function blockedClick(target) {
    if (!target || typeof target !== "object") return null;
    if (typeof target.href === "string" && target.href) {
      const navigation = blockedNavigation(target.href);
      if (navigation) {
        const site = sites.find((candidate) => candidate.id === navigation.siteId);
        const host = parseUrl(navigation.url)?.hostname ?? "";
        return {
          code: "protected_action",
          action: navigation.action,
          message: formatMessage(site?.clickBlockedMessage, { action: navigation.action, host }),
        };
      }
    }
    const page = parseUrl(target.pageUrl);
    if (!page) return null;
    const found = dangerousControlLabel(target.label, target.pageUrl);
    if (found) {
      return {
        code: "protected_action",
        term: found.term,
        message: formatMessage(found.site.labelMessage, { term: found.term, host: page.hostname }),
      };
    }
    return null;
  }

  /** Site hints (for example SEI's not-shared labels) that apply to a page URL. */
  function hintsFor(value) {
    const url = parseUrl(value);
    if (!url) return [];
    const hints = [];
    const seen = new Set();
    for (const site of matchingSites(url)) {
      for (const hint of site.hints) {
        if (seen.has(hint.code)) continue;
        seen.add(hint.code);
        hints.push({
          code: hint.code,
          message: hint.message,
          selector: hint.when.selector,
          color: hint.when.color,
          ...(hint.when.titlePrefix ? { titlePrefix: hint.when.titlePrefix } : {}),
        });
      }
    }
    return hints;
  }

  return { blockedNavigation, blockedClick, dangerousControlLabel, hintsFor };
}

/**
 * Read browser-guards.json from disk. A missing file uses the built-in
 * defaults; when the file exists it is the whole configuration. Malformed or
 * invalid files fall back to the defaults with a warning instead of disabling
 * protection.
 * @param {string | undefined | null} filePath
 * @param {{ readFileSync?: typeof readFileSync }} [options]
 */
export function loadBrowserGuardConfig(filePath, options = {}) {
  const read = options.readFileSync ?? readFileSync;
  if (!filePath) return { config: normalizeBrowserGuardConfig(DEFAULT_BROWSER_GUARD_CONFIG), warnings: [] };
  let text;
  try {
    text = read(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return { config: normalizeBrowserGuardConfig(DEFAULT_BROWSER_GUARD_CONFIG), warnings: [] };
    return { config: normalizeBrowserGuardConfig(DEFAULT_BROWSER_GUARD_CONFIG), warnings: [`browser guards config could not be read (${filePath}): ${error?.message || error}`] };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { config: normalizeBrowserGuardConfig(DEFAULT_BROWSER_GUARD_CONFIG), warnings: [`browser guards config is not valid JSON (${filePath}): ${error.message}`] };
  }
  try {
    return { config: normalizeBrowserGuardConfig(raw), warnings: [] };
  } catch (error) {
    return { config: normalizeBrowserGuardConfig(DEFAULT_BROWSER_GUARD_CONFIG), warnings: [`browser guards config rejected (${filePath}): ${error.message}`] };
  }
}

/**
 * Validate and atomically write the whole browser guard configuration.
 * @param {string} filePath
 * @param {unknown} rawConfig
 */
export async function saveBrowserGuardConfig(filePath, rawConfig) {
  if (typeof filePath !== "string" || !filePath.trim()) throw new Error("A browser guards config path is required.");
  const config = normalizeBrowserGuardConfig(rawConfig);
  const target = filePath.trim();
  await mkdir(dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
  return config;
}

/**
 * Remove the user file so the next load returns to the built-in defaults.
 * @param {string} filePath
 */
export async function resetBrowserGuardConfig(filePath) {
  if (typeof filePath === "string" && filePath.trim()) {
    await rm(filePath.trim(), { force: true });
  }
  return normalizeBrowserGuardConfig(DEFAULT_BROWSER_GUARD_CONFIG);
}
