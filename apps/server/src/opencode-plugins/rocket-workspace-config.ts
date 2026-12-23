/**
 * Rocket Workspace Config Plugin
 *
 * O motor roda com OPENCODE_DISABLE_PROJECT_CONFIG=1: ele não lê `opencode.json`
 * nem a pasta de configuração do OpenCode do workspace nem de suas pastas ancestrais. A configuração do
 * Rocket fica em `<workspace>/.rocket/`. O gancho `config` roda uma vez por
 * instância do motor (uma por diretório) e recebe o diretório no `input` do
 * plugin, então um único motor compartilhado serve vários workspaces.
 *
 * Formatos (os mesmos que o motor aceita na pasta de configuração do OpenCode):
 * - `agents/<nome>.md`: frontmatter YAML (description, mode, model, temperature,
 *   permission...) e corpo como prompt.
 * - `commands/<nome>.md`: frontmatter YAML (description, agent, model, subtask)
 *   e corpo como template.
 * - `skills/<nome>/SKILL.md`: registrada pela lista `skills.paths` do motor.
 *
 * Arquivos inválidos são ignorados com um aviso; nunca derrubam o motor.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseFrontmatter } from "../frontmatter.js";

const ROCKET_DIR = ".rocket";
const MAX_FILE_BYTES = 1024 * 1024;
const ITEM_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

type Item = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** Lê os `*.md` de uma pasta como pares nome -> { frontmatter, body }. */
async function readMarkdownItems(dir: string, label: string): Promise<Array<{ name: string; data: Item; body: string }>> {
  let entries: string[];
  try {
    entries = (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
  const items: Array<{ name: string; data: Item; body: string }> = [];
  for (const file of entries) {
    const path = join(dir, file);
    try {
      if ((await stat(path)).size > MAX_FILE_BYTES) throw new Error("arquivo grande demais");
      const parsed = parseFrontmatter(await readFile(path, "utf8"));
      const declared = typeof parsed.data.name === "string" ? parsed.data.name.trim() : "";
      const name = declared || file.replace(/\.md$/, "");
      if (!ITEM_NAME.test(name)) throw new Error(`nome inválido: ${name}`);
      const { name: _name, ...data } = parsed.data;
      items.push({ name, data, body: parsed.body.trim() });
    } catch (error) {
      console.warn(`[rocket-workspace-config] ${label} ignorado (${file}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return items;
}

// Single export: the OpenCode plugin loader treats every export as a plugin.
export const RocketWorkspaceConfig = async (input: { directory?: string }) => {
  const directory = typeof input?.directory === "string" ? input.directory : "";
  return {
    config: async (config: Record<string, unknown>) => {
      if (!directory) return;
      const root = join(directory, ROCKET_DIR);
      if (!(await isDirectory(root))) return;

      const agents = await readMarkdownItems(join(root, "agents"), "agente");
      if (agents.length) {
        const current = isRecord(config.agent) ? config.agent : {};
        const next: Record<string, unknown> = { ...current };
        for (const { name, data, body } of agents) {
          const previous = isRecord(next[name]) ? (next[name] as Item) : {};
          next[name] = { ...previous, ...data, ...(body ? { prompt: body } : {}) };
        }
        config.agent = next;
      }

      const commands = await readMarkdownItems(join(root, "commands"), "comando");
      if (commands.length) {
        const current = isRecord(config.command) ? config.command : {};
        const next: Record<string, unknown> = { ...current };
        for (const { name, data, body } of commands) {
          const previous = isRecord(next[name]) ? (next[name] as Item) : {};
          next[name] = { ...previous, ...data, template: body };
        }
        config.command = next;
      }

      const skillsDir = join(root, "skills");
      if (await isDirectory(skillsDir)) {
        const current = isRecord(config.skills) ? config.skills : {};
        const paths = Array.isArray(current.paths) ? (current.paths as unknown[]) : [];
        if (!paths.includes(skillsDir)) config.skills = { ...current, paths: [...paths, skillsDir] };
      }
    },
  };
};
