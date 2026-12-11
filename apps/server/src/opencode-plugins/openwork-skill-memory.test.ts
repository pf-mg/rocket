import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenWorkSkillMemory } from "./openwork-skill-memory.js";
import { applySkillMemoryUpdate, skillMemoryDirectory } from "../skills-memory.js";

let workspace: string;

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function writeSkill(name: string, body = "Follow these original instructions.") {
  const dir = join(workspace, ".opencode", "skills", name);
  await mkdir(dir, { recursive: true });
  const path = join(dir, "SKILL.md");
  await writeFile(path, `---\nname: ${name}\ndescription: Test skill ${name}\n---\n\n${body}\n`, "utf8");
  return { dir, path };
}

async function writeWorkspaceConfig(config: Record<string, unknown>) {
  const dir = join(workspace, ".opencode", "skill-memory");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "config.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

type Plugin = Awaited<ReturnType<typeof OpenWorkSkillMemory>>;
type AfterOutput = { title?: string; output?: unknown; metadata?: unknown };
type ToolContext = { directory: string };

function afterHook(plugin: Plugin) {
  return plugin["tool.execute.after"] as (input: unknown, output: AfterOutput) => Promise<void>;
}

async function runTool(plugin: Plugin, name: keyof Plugin["tool"], args: unknown) {
  const definition = plugin.tool[name] as { execute: (args: unknown, context: ToolContext) => Promise<string> };
  return JSON.parse(await definition.execute(args, { directory: workspace }));
}

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "openwork-skill-memory-plugin-"));
  await mkdir(join(workspace, ".git"), { recursive: true });
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe("skill tool integration", () => {
  test("appends operational memory to the skill result", async () => {
    const skill = await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      system: "Portal",
      procedures: [{
        title: "Open the report",
        steps: ["Click Estatísticas", "Open Relatórios"],
        confidence: "confirmed",
      }],
    });
    const plugin = await OpenWorkSkillMemory({ directory: workspace });
    const output: AfterOutput = {
      title: "Loaded skill: portal-skill",
      output: "<skill_content name=\"portal-skill\">Original instructions</skill_content>",
      metadata: { name: "portal-skill", dir: skill.dir },
    };

    await afterHook(plugin)({ tool: "skill", sessionID: "ses_test", args: { name: "portal-skill" } }, output);

    const text = String(output.output);
    expect(text).toContain("<skill_content name=\"portal-skill\">");
    expect(text).toContain("## Operational memory for skill \"portal-skill\"");
    expect(text).toContain("Click Estatísticas");
    expect(text).toContain("## Skill memory protocol");
    expect(text).toContain("Never store credentials");
    const metadata = output.metadata as Record<string, unknown>;
    expect(metadata.skillMemory).toMatchObject({
      skill: "portal-skill",
      hasMemory: true,
      procedureCount: 1,
      confirmedCount: 1,
    });
    // The skill file itself is never modified.
    const raw = await readFile(skill.path, "utf8");
    expect(raw).toContain("Follow these original instructions.");
  });

  test("records a first-run protocol without creating memory files", async () => {
    const skill = await writeSkill("new-skill");
    const plugin = await OpenWorkSkillMemory({ directory: workspace });
    const output: AfterOutput = {
      output: "original skill output",
      metadata: { name: "new-skill", dir: skill.dir },
    };

    await afterHook(plugin)({ tool: "skill", sessionID: "ses_test", args: { name: "new-skill" } }, output);

    expect(String(output.output)).toContain("No operational memory exists yet");
    expect(String(output.output)).toContain("skill_memory_update");
    expect(await pathExists(join(workspace, ".opencode", "skill-memory", "new-skill"))).toBe(false);
    expect((output.metadata as Record<string, any>).skillMemory.hasMemory).toBe(false);
  });

  test("leaves non-skill tools untouched", async () => {
    const plugin = await OpenWorkSkillMemory({ directory: workspace });
    const output: AfterOutput = { output: "tool output", metadata: {} };
    await afterHook(plugin)({ tool: "bash", sessionID: "ses_test", args: {} }, output);
    expect(output.output).toBe("tool output");
    expect(output.metadata).toEqual({});
  });

  test("does not touch the skill result when memory is disabled", async () => {
    await writeSkill("portal-skill");
    await writeWorkspaceConfig({ enabled: false });
    const plugin = await OpenWorkSkillMemory({ directory: workspace });
    const output: AfterOutput = { output: "original skill output", metadata: { name: "portal-skill" } };

    await afterHook(plugin)({ tool: "skill", sessionID: "ses_test", args: { name: "portal-skill" } }, output);

    expect(output.output).toBe("original skill output");
    expect(output.metadata).toEqual({ name: "portal-skill" });
  });
});

describe("system prompt index", () => {
  test("lists skills with memory", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Known path", steps: ["Step"], confidence: "confirmed" }],
    });
    const plugin = await OpenWorkSkillMemory({ directory: workspace });
    const output = { system: ["base prompt"] };

    await (plugin["experimental.chat.system.transform"] as any)({}, output);

    expect(output.system).toHaveLength(1);
    expect(output.system[0]).toContain("## Skill memory");
    expect(output.system[0]).toContain("portal-skill (1 confirmed)");
    expect(output.system[0]).toContain("base prompt");
  });

  test("stays silent when no skill has memory", async () => {
    const plugin = await OpenWorkSkillMemory({ directory: workspace });
    const output = { system: ["base prompt"] };
    await (plugin["experimental.chat.system.transform"] as any)({}, output);
    expect(output.system).toEqual(["base prompt"]);
  });

  test("stays silent when memory is disabled", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Known path", steps: ["Step"], confidence: "confirmed" }],
    });
    await writeWorkspaceConfig({ enabled: false });
    const plugin = await OpenWorkSkillMemory({ directory: workspace });
    const output = { system: ["base prompt"] };
    await (plugin["experimental.chat.system.transform"] as any)({}, output);
    expect(output.system).toEqual(["base prompt"]);
  });
});

describe("memory tools", () => {
  test("update, read and list round-trip", async () => {
    await writeSkill("portal-skill");
    const plugin = await OpenWorkSkillMemory({ directory: workspace });

    const update = await runTool(plugin, "skill_memory_update", {
      skill: "portal-skill",
      reason: "Validated first run",
      procedures: [{
        title: "Open the report",
        steps: ["Click Estatísticas"],
        confidence: "confirmed",
      }],
    });
    expect(update.ok).toBe(true);
    expect(update.changed).toBe(true);
    expect(update.memoryPath).toContain("skill-memory/portal-skill/memory.json");
    expect(await pathExists(join(skillMemoryDirectory(workspace, "portal-skill"), "memory.json"))).toBe(true);

    const read = await runTool(plugin, "skill_memory_read", { skill: "portal-skill" });
    expect(read.ok).toBe(true);
    expect(read.document.procedures[0].title).toBe("Open the report");
    expect(read.markdown).toContain("Click Estatísticas");

    const list = await runTool(plugin, "skill_memory_list", {});
    expect(list.skills.map((entry: { skill: string }) => entry.skill)).toEqual(["portal-skill"]);
  });

  test("update returns a structured error when memory is disabled", async () => {
    await writeSkill("portal-skill");
    await writeWorkspaceConfig({ enabled: false });
    const plugin = await OpenWorkSkillMemory({ directory: workspace });

    const result = await runTool(plugin, "skill_memory_update", {
      skill: "portal-skill",
      procedures: [{ title: "Known path", steps: ["Step"] }],
    });

    expect(result.ok).toBe(false);
    expect(result.code).toBe("skill_memory_disabled");
    expect(await pathExists(join(workspace, ".opencode", "skill-memory", "portal-skill"))).toBe(false);
  });

  test("update returns a structured error when automatic updates are disabled", async () => {
    await writeSkill("portal-skill");
    const configDir = join(workspace, ".opencode", "skill-memory", "portal-skill");
    await mkdir(configDir, { recursive: true });
    await writeFile(join(configDir, "config.json"), JSON.stringify({ automaticUpdates: false }), "utf8");
    const plugin = await OpenWorkSkillMemory({ directory: workspace });

    const result = await runTool(plugin, "skill_memory_update", {
      skill: "portal-skill",
      procedures: [{ title: "Known path", steps: ["Step"] }],
    });

    expect(result.ok).toBe(false);
    expect(result.code).toBe("skill_memory_updates_disabled");
  });

  test("rejects invalid skill names with a structured error", async () => {
    const plugin = await OpenWorkSkillMemory({ directory: workspace });
    const result = await runTool(plugin, "skill_memory_update", {
      skill: "../escape",
      procedures: [{ title: "Known path", steps: ["Step"] }],
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("invalid_skill_name");
  });
});
