/**
 * Resumo do que o motor lê da pasta de configuração global do Rocket
 * (`<engine.config>/opencode`), onde a Biblioteca grava o que vale para todos
 * os workspaces.
 *
 * O motor relê parte disso ao recriar uma instância e guarda o resto na
 * memória do processo, então o resumo tem duas partes:
 * - `process`: `opencode.jsonc` (MCPs, plugins, provedores) e os arquivos de
 *   plugin, que só valem em um processo novo.
 * - `instance`: skills, comandos e agentes, relidos a cada instância.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { rocketWorkspacePaths } from "@openwork/paths";
import { parse } from "jsonc-parser";

const CONFIG_FILES = ["config.json", "opencode.json", "opencode.jsonc"];
const PROCESS_DIRS = ["plugin", "plugins"];
const INSTANCE_DIRS = ["skill", "skills", "command", "commands", "agent", "agents"];
const IGNORED_ENTRIES = new Set(["node_modules", ".git", ".DS_Store"]);
/** Acima disto, tamanho e data bastam: evita ler anexos grandes a cada recarga. */
const MAX_HASHED_FILE_BYTES = 1024 * 1024;
const MAX_DEPTH = 8;

export type EngineGlobalConfigDigest = { process: string; instance: string };

type Digest = ReturnType<typeof createHash>;

async function hashConfigFile(digest: Digest, path: string): Promise<void> {
  const raw = await readFile(path, "utf8").catch(() => null);
  if (raw === null) return;
  const parsed: unknown = parse(raw, [], { allowTrailingComma: true });
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    digest.update(`${path}\u0000${raw}\u0000`);
    return;
  }
  // O próprio motor cria o arquivo só com `$schema`; isso não é uma mudança.
  const { $schema: _schema, ...settings } = parsed as Record<string, unknown>;
  if (Object.keys(settings).length === 0) return;
  digest.update(`${path}\u0000${JSON.stringify(settings)}\u0000`);
}

async function hashTree(digest: Digest, path: string, depth = 0): Promise<void> {
  // `stat` segue links: skills podem ser atalhos para outra pasta.
  const info = await stat(path).catch(() => null);
  if (!info) return;
  if (info.isDirectory()) {
    if (depth >= MAX_DEPTH) return;
    const names = (await readdir(path).catch(() => [])).filter((name) => !IGNORED_ENTRIES.has(name)).sort();
    for (const name of names) await hashTree(digest, join(path, name), depth + 1);
    return;
  }
  if (!info.isFile()) return;
  digest.update(`${path}\u0000${info.size}\u0000`);
  if (info.size > MAX_HASHED_FILE_BYTES) digest.update(String(info.mtimeMs));
  else digest.update(await readFile(path).catch(() => ""));
  digest.update("\u0000");
}

export async function digestEngineGlobalConfig(directory: string): Promise<EngineGlobalConfigDigest> {
  const processDigest = createHash("sha256");
  const instanceDigest = createHash("sha256");
  for (const name of CONFIG_FILES) await hashConfigFile(processDigest, join(directory, name));
  for (const name of PROCESS_DIRS) await hashTree(processDigest, join(directory, name));
  for (const name of INSTANCE_DIRS) await hashTree(instanceDigest, join(directory, name));
  return { process: processDigest.digest("hex"), instance: instanceDigest.digest("hex") };
}

/** Resumo do que vale só para um workspace (`<workspace>/.rocket/`), relido a cada instância. */
export async function digestEngineWorkspaceConfig(workspacePath: string): Promise<string> {
  const { skills, commands, agents } = rocketWorkspacePaths(workspacePath);
  const digest = createHash("sha256");
  for (const path of [skills, commands, agents]) await hashTree(digest, path);
  return digest.digest("hex");
}
