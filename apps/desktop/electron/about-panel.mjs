export const ROCKET_HOMEPAGE_URL = "https://github.com/pf-mg/rocket";

/**
 * Build the options used by Electron's native About panel. Keep the version
 * explicit so unpackaged runs do not fall back to the Electron framework
 * version, and only pass iconPath where Electron supports it (Windows/Linux).
 */
export function buildAboutPanelOptions({
  appName,
  version,
  iconPath = null,
  platform = process.platform,
  year = new Date().getFullYear(),
  homepageUrl = ROCKET_HOMEPAGE_URL,
}) {
  const normalizedName = String(appName ?? "").trim() || "Rocket";
  const normalizedVersion = String(version ?? "").trim() || "0.0.0";
  const options = {
    applicationName: normalizedName,
    applicationVersion: normalizedVersion,
    version: normalizedVersion,
    copyright: `© ${year} Rocket contributors`,
    credits: [
      "Aplicativo desktop institucional para trabalhar com agentes e modelos de IA, com controle sobre onde a inferência acontece.",
      "Baseado no OpenWork (MIT).",
    ].join("\n"),
    authors: ["Rocket contributors"],
    website: homepageUrl,
  };
  if (iconPath && platform !== "darwin") {
    options.iconPath = iconPath;
  }
  return options;
}

export function applyAboutPanelOptions(app, options) {
  if (typeof app?.setAboutPanelOptions !== "function" || !options) return false;
  app.setAboutPanelOptions(options);
  return true;
}
