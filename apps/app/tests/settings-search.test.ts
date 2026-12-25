import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { setLocale, t } from "../src/i18n";
import en from "../src/i18n/locales/en";
import ptBR from "../src/i18n/locales/pt-BR";
import {
  normalizeSettingsSearchText,
  searchSettings,
  type SettingsSearchRequirement,
  type SettingsSearchText,
} from "../src/react-app/domains/settings/settings-search";
import { SETTINGS_SEARCH_ENTRIES } from "../src/react-app/domains/settings/settings-search-entries";
import {
  getGlobalSettingsTabs,
  getSettingsTabDescription,
  getSettingsTabLabel,
  getWorkspaceSettingsTabs,
} from "../src/react-app/domains/settings/shell/settings-page";

const ALL_REQUIREMENTS = new Set<SettingsSearchRequirement>([
  "desktop",
  "electron",
  "local-runtime",
  "native-menu-bar",
  "alpha-channel",
]);

function search(
  query: string,
  options: { developerMode?: boolean; requirements?: Set<SettingsSearchRequirement> } = {},
) {
  const tabs = [
    "general" as const,
    ...getWorkspaceSettingsTabs(),
    ...getGlobalSettingsTabs(options.developerMode ?? false, { autoUpdate: true }),
  ];
  return searchSettings(
    query,
    tabs.map((tab) => ({ tab, label: getSettingsTabLabel(tab), description: getSettingsTabDescription(tab) })),
    options.requirements ?? ALL_REQUIREMENTS,
  );
}

afterEach(() => setLocale("pt-BR"));

describe("settings search", () => {
  test("finds an option by its text, not only by the page name", () => {
    setLocale("pt-BR");
    const [first] = search("barra de título");
    expect(first?.id).toBe("appearance.titlebar");
    expect(first?.path).toBe("appearance");
    expect(first?.anchors[0]).toBe(t("settings.hide_titlebar"));
  });

  test("ignores accents and case in both directions", () => {
    setLocale("pt-BR");
    const accented = search("título").map((result) => result.id);
    expect(accented).toContain("appearance.titlebar");
    expect(search("TITULO").map((result) => result.id)).toEqual(accented);
    expect(search("variaveis de ambiente")[0]?.id).toBe("environment.variables");
  });

  test("finds plurals from the singular and the reverse", () => {
    setLocale("pt-BR");
    expect(search("permissão").map((result) => result.id)).toContain("page:permissions");
    expect(search("temas").map((result) => result.id)).toContain("appearance.theme");
  });

  test("ranks an exact title first", () => {
    setLocale("pt-BR");
    expect(search("modelo")[0]?.id).toBe("preferences.model");
  });

  test("follows the interface language", () => {
    setLocale("en");
    expect(search("titlebar").map((result) => result.id)).toContain("appearance.titlebar");
    expect(search("titulo")).toEqual([]);
    setLocale("pt-BR");
    expect(search("titulo").length).toBeGreaterThan(0);
  });

  test("matches descriptions and shows the matching text", () => {
    setLocale("pt-BR");
    const theme = search("escuro").find((result) => result.id === "appearance.theme");
    expect(normalizeSettingsSearchText(theme?.excerpt ?? "")).toContain("escuro");
  });

  test("requires every word, and only at the start of words", () => {
    setLocale("pt-BR");
    expect(search("tema inexistente")).toEqual([]);
    expect(search("itulo")).toEqual([]);
    expect(search("   ")).toEqual([]);
    expect(search("...")).toEqual([]);
  });

  test("opens the Library section or item that holds the option", () => {
    setLocale("pt-BR");
    expect(search("raiz confiavel")[0]?.path).toBe("extensions/pleiades");
  });

  test("leaves out options and pages that are not rendered", () => {
    setLocale("pt-BR");
    const web = search("titulo", { requirements: new Set() }).map((result) => result.id);
    expect(web).not.toContain("appearance.titlebar");
    expect(search("auditoria").some((result) => result.tab === "debug")).toBe(false);
    expect(search("auditoria", { developerMode: true }).some((result) => result.tab === "debug")).toBe(true);
  });
});

describe("settings search entries", () => {
  const keysOf = (texts: Array<SettingsSearchText | undefined>) =>
    texts.filter((text): text is string => typeof text === "string");

  test("have unique ids and texts translated to Portuguese and English", () => {
    const ids = SETTINGS_SEARCH_ENTRIES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    const missing = SETTINGS_SEARCH_ENTRIES
      .flatMap((entry) => keysOf([entry.title, entry.section, ...(entry.texts ?? [])]))
      .filter((key) => !(key in en) || !(key in ptBR));
    expect(missing).toEqual([]);
  });

  test("cover every option title of the settings pages", () => {
    const domains = fileURLToPath(new URL("../src/react-app/domains/", import.meta.url));
    const pages = [
      "workspace/workspace-settings-view.tsx",
      "settings/pages/preferences-view.tsx",
      "settings/pages/ai-view.tsx",
      "settings/pages/advanced-view-sections.tsx",
      "settings/pages/recovery-view.tsx",
      "settings/pages/environment-view.tsx",
      "settings/pages/updates-view.tsx",
      "settings/pages/about-view.tsx",
      "settings/panels/authorized-folders-panel.tsx",
      "settings/panels/autonomy-panel.tsx",
      "settings/panels/browser-guards-panel.tsx",
      "settings/panels/effective-permissions-panel.tsx",
      "settings/appearance/theme-section.tsx",
      "settings/appearance/language-section.tsx",
      "settings/appearance/window-section.tsx",
    ];
    // Titles that no user can reach, or that report a status instead of naming an option.
    const notSearchable = new Set([
      "settings.opencode_section_label",
      "settings.enable_exa",
      "settings.open_deeplink_title",
      "settings.connection_title",
      "settings.update_checking",
      "settings.update_available_version",
      "settings.update_blocked_version",
      "settings.update_downloading",
      "settings.update_ready_version",
      "settings.update_uptodate",
    ]);
    const indexed = new Set(
      SETTINGS_SEARCH_ENTRIES.flatMap((entry) => keysOf([entry.title, entry.section])),
    );
    const missing = pages.flatMap((page) => {
      const source = readFileSync(`${domains}${page}`, "utf8");
      return [...source.matchAll(/<(LayoutSection(?:Item)?Title|h3)\b[^>]*>([\s\S]*?)<\/\1>/g)]
        .flatMap((title) => [...title[2].matchAll(/\bt\("([^"]+)"/g)].map((call) => call[1]))
        .filter((key) => !indexed.has(key) && !notSearchable.has(key))
        .map((key) => `${page}: ${key}`);
    });
    expect(missing).toEqual([]);
  });
});
