import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RocketWorkspaceConfig } from "./rocket-workspace-config.js";

const roots: string[] = [];
async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "rocket-ws-config-"));
  roots.push(root);
  return root;
}
async function put(file: string, content: string) {
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, content, "utf8");
}
async function applyConfig(directory: string, config: Record<string, unknown> = {}) {
  const hooks = await RocketWorkspaceConfig({ directory });
  await hooks.config(config);
  return config;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("rocket-workspace-config", () => {
  test("carrega agentes, comandos e skills de .rocket/ e ignora .opencode/ e opencode.json", async () => {
    const root = await workspace();
    await put(join(root, ".rocket", "agents", "revisor.md"), "---\ndescription: Revisa\nmode: primary\ntemperature: 0.1\n---\nRevise o código.\n");
    await put(join(root, ".rocket", "commands", "resumo.md"), "---\ndescription: Resume\nagent: revisor\nsubtask: true\n---\nResuma $ARGUMENTS\n");
    await put(join(root, ".rocket", "skills", "x", "SKILL.md"), "---\nname: x\ndescription: d\n---\ncorpo\n");
    await put(join(root, ".opencode", "agents", "externo.md"), "---\ndescription: e\n---\nx\n");
    await put(join(root, "opencode.json"), JSON.stringify({ agent: { json: { description: "j" } } }));

    const config = await applyConfig(root);

    expect(config.agent).toEqual({ revisor: { description: "Revisa", mode: "primary", temperature: 0.1, prompt: "Revise o código." } });
    expect(config.command).toEqual({ resumo: { description: "Resume", agent: "revisor", subtask: true, template: "Resuma $ARGUMENTS" } });
    expect(config.skills).toEqual({ paths: [join(root, ".rocket", "skills")] });
  });

  test("preserva a configuração existente e mescla o item do arquivo por cima", async () => {
    const root = await workspace();
    await put(join(root, ".rocket", "agents", "openwork.md"), "---\ndescription: Novo\n---\nPrompt do workspace\n");

    const config = await applyConfig(root, {
      agent: { openwork: { mode: "primary", description: "Antigo" }, outro: { description: "o" } },
      skills: { paths: ["/global/skills"] },
    });

    expect(config.agent).toEqual({
      openwork: { mode: "primary", description: "Novo", prompt: "Prompt do workspace" },
      outro: { description: "o" },
    });
    expect(config.skills).toEqual({ paths: ["/global/skills"] });
  });

  test("ignora arquivos inválidos sem derrubar os demais", async () => {
    const root = await workspace();
    await put(join(root, ".rocket", "commands", "quebrado.md"), "---\ndescription: [aberto\n---\nx\n");
    await put(join(root, ".rocket", "commands", "../comandos ruins.md"), "x");
    await put(join(root, ".rocket", "commands", "ok.md"), "Faça isto\n");

    const config = await applyConfig(root);

    expect(config.command).toEqual({ ok: { template: "Faça isto" } });
  });

  test("sem .rocket/ ou sem diretório não altera a configuração", async () => {
    const root = await workspace();
    expect(await applyConfig(root, { agent: { a: {} } })).toEqual({ agent: { a: {} } });
    expect(await applyConfig("", {})).toEqual({});
  });

  test("cada diretório recebe só a configuração do próprio workspace", async () => {
    const a = await workspace();
    const b = await workspace();
    await put(join(a, ".rocket", "commands", "so-a.md"), "a\n");
    await put(join(b, ".rocket", "commands", "so-b.md"), "b\n");

    expect(Object.keys((await applyConfig(a)).command as object)).toEqual(["so-a"]);
    expect(Object.keys((await applyConfig(b)).command as object)).toEqual(["so-b"]);
  });
});
