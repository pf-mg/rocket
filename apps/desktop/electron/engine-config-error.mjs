import { mkdir, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveRocketPaths } from "@openwork/paths";

// Diagnóstico de erro de configuração do motor (requisitos 7.1 a 7.3).

const ANSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const HEADER_PATTERN = /^\s*(?:Error:\s*)?Configuration is invalid at (.+?)\s*$/;
const DETAIL_PATTERN = /^\s*↳\s?(.*?)\s*$/;

export const DEFAULT_ENGINE_CONFIG = `${JSON.stringify({ $schema: "https://opencode.ai/config.json" }, null, 2)}\n`;

/**
 * Extrai o arquivo e o trecho de uma saída `Configuration is invalid at <caminho>`
 * seguida de linhas `↳`. Aceita códigos ANSI. Devolve null fora desse formato.
 * @param {unknown} output
 * @returns {{ file: string, details: string[] } | null}
 */
export function parseEngineConfigError(output) {
  if (typeof output !== "string") return null;
  const lines = output.replace(ANSI_PATTERN, "").split(/\r\n|\r|\n/);
  const start = lines.findIndex((line) => HEADER_PATTERN.test(line));
  if (start < 0) return null;
  const file = HEADER_PATTERN.exec(lines[start])[1];
  const details = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue;
    const match = DETAIL_PATTERN.exec(line);
    if (!match) break;
    details.push(match[1]);
  }
  return { file, details };
}

function rocketPathsFor({ userDataPath, platform = process.platform, env = process.env, homeDir = os.homedir() }) {
  // A raiz do Rocket é ROCKET_APP_ROOT (definida pelo desktop); sem ela vale a pasta informada.
  const appRoot = String(env?.ROCKET_APP_ROOT ?? "").trim() || userDataPath;
  return resolveRocketPaths({ platform, env, homeDir, identity: "rocket", appRoot });
}

/**
 * Parser + posse: `owned` é verdadeiro só para arquivo dentro de uma Pasta_do_Rocket.
 */
export function diagnoseEngineConfigError(output, options) {
  const parsed = parseEngineConfigError(output);
  if (!parsed) return null;
  return { ...parsed, owned: rocketPathsFor(options).isRocketOwned(parsed.file) };
}

function backupStamp(now) {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/**
 * Renomeia o arquivo para `.bak-<data>` e recria o padrão. Recusa arquivo fora das Pastas_do_Rocket.
 */
export async function restoreDefaultEngineConfig(file, options, now = new Date()) {
  if (typeof file !== "string" || !rocketPathsFor(options).isRocketOwned(file)) {
    return { ok: false, reason: "O arquivo não está em uma pasta do Rocket." };
  }
  const backup = `${file}.bak-${backupStamp(now)}`;
  try {
    await rename(file, backup);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
  try {
    await mkdir(path.dirname(file), { recursive: true });
    const isJson = /\.jsonc?$/i.test(file);
    await writeFile(file, isJson ? DEFAULT_ENGINE_CONFIG : "", "utf8");
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true, backup };
}

export function registerEngineConfigIpc({ ipcMain, shell, getUserDataPath }) {
  const options = () => ({ userDataPath: getUserDataPath() });
  ipcMain.handle("openwork:engineConfig:diagnose", async (_event, output) => diagnoseEngineConfigError(output, options()));
  ipcMain.handle("openwork:engineConfig:open", async (_event, output) => {
    const diagnosis = diagnoseEngineConfigError(output, options());
    if (!diagnosis?.owned) return { ok: false, reason: "O arquivo não está em uma pasta do Rocket." };
    const error = await shell.openPath(diagnosis.file);
    return error ? { ok: false, reason: error } : { ok: true };
  });
  ipcMain.handle("openwork:engineConfig:restore", async (_event, output) => {
    const diagnosis = diagnoseEngineConfigError(output, options());
    if (!diagnosis?.owned) return { ok: false, reason: "O arquivo não está em uma pasta do Rocket." };
    return restoreDefaultEngineConfig(diagnosis.file, options());
  });
}
