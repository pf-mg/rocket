import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applySkillMemoryUpdate,
  listSkillMemories,
  readSkillMemory,
  readSkillMemoryConfig,
  renderSkillMemoryForAgent,
  renderSkillMemoryMarkdown,
  skillMemoryDirectory,
  writeSkillMemoryConfig,
} from "./skills-memory.js";

let workspace: string;

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function writeSkill(name: string, body = "Original skill instructions") {
  const dir = join(workspace, ".opencode", "skills", name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: Test skill ${name}\n---\n\n${body}\n`,
    "utf8",
  );
  return join(dir, "SKILL.md");
}

async function writeWorkspaceConfig(config: Record<string, unknown>) {
  const dir = join(workspace, ".opencode", "skill-memory");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "config.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "openwork-skill-memory-"));
  await mkdir(join(workspace, ".git"), { recursive: true });
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe("first execution without memory", () => {
  test("reads an empty, enabled memory without creating files", async () => {
    await writeSkill("portal-skill");

    const result = await readSkillMemory(workspace, "portal-skill");

    expect(result.config.enabled).toBe(true);
    expect(result.summary.hasMemory).toBe(false);
    expect(result.summary.procedureCount).toBe(0);
    expect(result.document).toBeNull();
    expect(result.markdown).toBeNull();
    expect(await pathExists(join(workspace, ".opencode", "skill-memory"))).toBe(false);
  });
});

describe("loading and reusing memory", () => {
  test("persists a validated procedure and reuses it on the next load", async () => {
    await writeSkill("portal-skill");

    const write = await applySkillMemoryUpdate(workspace, "portal-skill", {
      reason: "First validated run",
      system: "Portal institucional",
      procedures: [{
        title: "Open the monthly report",
        steps: ["Open the portal", "Click Estatísticas", "Open Relatórios mensais"],
        urls: ["https://portal.example/reports"],
        selectors: { statisticsMenu: "Estatísticas", reportLink: "Relatórios mensais" },
        confidence: "confirmed",
      }],
    });

    expect(write.changed).toBe(true);
    expect(write.changes.join(" ")).toContain("Open the monthly report");
    expect(await pathExists(join(skillMemoryDirectory(workspace, "portal-skill"), "memory.json"))).toBe(true);
    expect(await pathExists(join(skillMemoryDirectory(workspace, "portal-skill"), "operational.md"))).toBe(true);

    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.summary.hasMemory).toBe(true);
    expect(loaded.summary.procedureCount).toBe(1);
    expect(loaded.summary.confirmedCount).toBe(1);
    expect(loaded.document?.procedures[0]?.steps).toContain("Click Estatísticas");
    expect(loaded.markdown).toContain("Estatísticas");

    const agentView = renderSkillMemoryForAgent(loaded.document!);
    expect(agentView).toContain("Open the monthly report");
    expect(agentView).toContain("Estatísticas");
    expect(agentView).toContain("confirmed");
  });

  test("merges by title instead of duplicating procedures", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Old path"], confidence: "confirmed" }],
    });
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["New path"], confidence: "confirmed" }],
    });

    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.document?.procedures).toHaveLength(1);
    expect(loaded.document?.procedures[0]?.steps).toEqual(["New path"]);
  });
});

describe("knowledge integrity", () => {
  test("provisional observations do not overwrite confirmed steps", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Confirmed path"], confidence: "confirmed" }],
    });

    const provisional = await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Guess"], confidence: "provisional" }],
    });

    expect(provisional.warnings.join(" ")).toContain("Kept the previously confirmed version");
    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.document?.procedures[0]?.steps).toEqual(["Confirmed path"]);
    expect(loaded.document?.procedures[0]?.confidence).toBe("confirmed");
  });

  test("a failed update never destroys previously validated knowledge", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Confirmed path"], confidence: "confirmed" }],
    });
    const memoryPath = join(skillMemoryDirectory(workspace, "portal-skill"), "memory.json");
    const before = await readFile(memoryPath, "utf8");

    await expect(applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Broken", steps: [], confidence: "confirmed" }],
    })).rejects.toThrow("needs at least one concrete step");

    expect(await readFile(memoryPath, "utf8")).toBe(before);
  });

  test("repairs an invalid memory.json while preserving the raw bytes in history", async () => {
    await writeSkill("portal-skill");
    const dir = skillMemoryDirectory(workspace, "portal-skill");
    await mkdir(dir, { recursive: true });
    const invalid = "{ this is not json\n";
    await writeFile(join(dir, "memory.json"), invalid, "utf8");

    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.document).toBeNull();
    expect(loaded.warning).toContain("not valid JSON");

    await applySkillMemoryUpdate(workspace, "portal-skill", {
      reason: "Repair after manual edit",
      procedures: [{ title: "Monthly report", steps: ["Path"], confidence: "confirmed" }],
    });

    const repaired = await readSkillMemory(workspace, "portal-skill");
    expect(repaired.document?.procedures[0]?.title).toBe("Monthly report");
    const history = await readdir(join(dir, "history"));
    const quarantine = history.find((name) => name.endsWith("-invalid.json"));
    expect(quarantine).toBeTruthy();
    expect(await readFile(join(dir, "history", quarantine!), "utf8")).toBe(invalid);
  });

  test("a no-op update does not rewrite memory", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Confirmed path"], confidence: "confirmed" }],
    });
    const memoryPath = join(skillMemoryDirectory(workspace, "portal-skill"), "memory.json");
    const before = await readFile(memoryPath, "utf8");

    const result = await applySkillMemoryUpdate(workspace, "portal-skill", { note: "" });
    expect(result.changed).toBe(false);
    expect(await readFile(memoryPath, "utf8")).toBe(before);
  });
});

describe("change detection and obsolete procedures", () => {
  test("detects that SKILL.md changed after memory was recorded", async () => {
    const skillPath = await writeSkill("portal-skill", "First instructions");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Path"], confidence: "confirmed" }],
    });

    const stable = await readSkillMemory(workspace, "portal-skill", { checkSkillSource: true });
    expect(stable.summary.skillChanged).toBe(false);

    await writeFile(skillPath, "---\nname: portal-skill\ndescription: Updated skill\n---\n\nUpdated instructions\n", "utf8");
    const changed = await readSkillMemory(workspace, "portal-skill", { checkSkillSource: true });
    expect(changed.summary.skillChanged).toBe(true);
  });

  test("superseding preserves the old procedure and records the replacement", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ id: "old-menu", title: "Old menu path", steps: ["Click Estatísticas"], confidence: "confirmed" }],
    });

    const result = await applySkillMemoryUpdate(workspace, "portal-skill", {
      reason: "Menu moved",
      supersede: ["old-menu"],
      procedures: [{ id: "new-menu", title: "New menu path", steps: ["Click Relatórios"], confidence: "confirmed" }],
    });

    expect(result.changed).toBe(true);
    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.summary.supersededCount).toBe(1);
    expect(loaded.summary.confirmedCount).toBe(1);
    const old = loaded.document?.procedures.find((procedure) => procedure.id === "old-menu");
    expect(old?.status).toBe("superseded");
    expect(loaded.markdown).toContain("Historical procedures (superseded)");
    expect(loaded.markdown).toContain("Old menu path");
    expect(renderSkillMemoryForAgent(loaded.document!)).not.toContain("Click Estatísticas");
  });

  test("validate promotes a provisional procedure to confirmed", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Path"], confidence: "provisional" }],
    });
    const result = await applySkillMemoryUpdate(workspace, "portal-skill", {
      validate: ["Monthly report"],
    });
    expect(result.changed).toBe(true);
    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.document?.procedures[0]?.confidence).toBe("confirmed");
    expect(loaded.document?.procedures[0]?.lastValidatedAt).toBeTruthy();
  });
});

describe("history", () => {
  test("writes a readable snapshot before each change", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      reason: "Initial",
      procedures: [{ title: "Monthly report", steps: ["First path"], confidence: "confirmed" }],
    });
    const historyDir = join(skillMemoryDirectory(workspace, "portal-skill"), "history");
    const firstFiles = await readdir(historyDir);
    expect(firstFiles.length).toBe(1);

    await applySkillMemoryUpdate(workspace, "portal-skill", {
      reason: "Path changed",
      procedures: [{ title: "Monthly report", steps: ["Second path"], confidence: "confirmed" }],
    });

    const files = (await readdir(historyDir)).sort();
    expect(files.length).toBe(2);
    const newest = await readFile(join(historyDir, files.at(-1)!), "utf8");
    expect(newest).toContain("Path changed");
    expect(newest).toContain("First path");
  });

  test("preserveHistory=false skips snapshots", async () => {
    await writeSkill("portal-skill");
    await writeSkillMemoryConfig(workspace, "portal-skill", { preserveHistory: false });
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Path"], confidence: "confirmed" }],
    });
    const historyDir = join(skillMemoryDirectory(workspace, "portal-skill"), "history");
    expect(await pathExists(historyDir)).toBe(false);
  });
});

describe("configuration", () => {
  test("workspace disable blocks reads and writes", async () => {
    await writeSkill("portal-skill");
    await writeWorkspaceConfig({ enabled: false });

    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.config.enabled).toBe(false);
    await expect(applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Path"], confidence: "confirmed" }],
    })).rejects.toThrow("disabled");
  });

  test("per-skill config overrides workspace defaults", async () => {
    await writeSkill("portal-skill");
    await writeWorkspaceConfig({ enabled: false });
    await writeSkillMemoryConfig(workspace, "portal-skill", { enabled: true, automaticUpdates: false });

    const config = await readSkillMemoryConfig(workspace, "portal-skill");
    expect(config.enabled).toBe(true);
    expect(config.automaticUpdates).toBe(false);
    await expect(applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Path"], confidence: "confirmed" }],
    })).rejects.toThrow("Automatic skill memory updates are disabled");
  });

  test("read-only projects can still load memory", async () => {
    await writeSkill("portal-skill");
    await applySkillMemoryUpdate(workspace, "portal-skill", {
      procedures: [{ title: "Monthly report", steps: ["Path"], confidence: "confirmed" }],
    });
    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.markdown).toContain("Monthly report");
  });
});

describe("concurrent executions", () => {
  test("serializes parallel updates without losing procedures", async () => {
    await writeSkill("portal-skill");
    await Promise.all(
      Array.from({ length: 12 }, (_, index) => applySkillMemoryUpdate(workspace, "portal-skill", {
        procedures: [{
          title: `Procedure ${index}`,
          steps: [`Step ${index}`],
          confidence: "confirmed",
        }],
      })),
    );

    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.document?.procedures).toHaveLength(12);
    expect(new Set(loaded.document?.procedures.map((procedure) => procedure.title)).size).toBe(12);
  });

  test("parallel updates of the same procedure converge on one entry", async () => {
    await writeSkill("portal-skill");
    await Promise.all(
      Array.from({ length: 8 }, (_, index) => applySkillMemoryUpdate(workspace, "portal-skill", {
        procedures: [{
          title: "Monthly report",
          steps: [`Path ${index}`],
          confidence: "confirmed",
        }],
      })),
    );

    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.document?.procedures).toHaveLength(1);
  });
});

describe("compatibility and listing", () => {
  test("legacy skills without a memory directory keep working", async () => {
    const skillPath = await writeSkill("legacy-skill", "Legacy body");
    const before = await readFile(skillPath, "utf8");

    const loaded = await readSkillMemory(workspace, "legacy-skill");
    expect(loaded.document).toBeNull();
    expect(await readFile(skillPath, "utf8")).toBe(before);
    expect(await pathExists(join(workspace, ".opencode", "skill-memory", "legacy-skill"))).toBe(false);
  });

  test("lists only skills with stored memory", async () => {
    await writeSkill("with-memory");
    await writeSkill("without-memory");
    await applySkillMemoryUpdate(workspace, "with-memory", {
      procedures: [{ title: "Known path", steps: ["Step"], confidence: "confirmed" }],
    });

    const memories = await listSkillMemories(workspace);
    expect(memories.map((memory) => memory.skill)).toEqual(["with-memory"]);
    expect(memories[0]?.confirmedCount).toBe(1);
  });

  test("a per-skill disable removes the skill from the memory index", async () => {
    await writeSkill("with-memory");
    await applySkillMemoryUpdate(workspace, "with-memory", {
      procedures: [{ title: "Known path", steps: ["Step"], confidence: "confirmed" }],
    });
    await writeSkillMemoryConfig(workspace, "with-memory", { enabled: false });

    expect(await listSkillMemories(workspace)).toEqual([]);
    const loaded = await readSkillMemory(workspace, "with-memory");
    expect(loaded.summary.hasMemory).toBe(true);
    expect(loaded.config.enabled).toBe(false);
  });

  test("rejects unsafe skill names", async () => {
    await expect(readSkillMemory(workspace, "../escape")).rejects.toThrow("Invalid skill name");
  });

  test("accepts the frontmatter spelling and keys memory by the folder name", async () => {
    const skillDir = join(workspace, ".opencode", "skills", "bi-pf-relatorio-mensal-ideal");
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      join(skillDir, "SKILL.md"),
      "---\nname: bi-pf-relatorio-mensal-IDEAL\ndescription: Upper case skill\n---\n\nBody\n",
      "utf8",
    );

    const write = await applySkillMemoryUpdate(workspace, "bi-pf-relatorio-mensal-IDEAL", {
      procedures: [{ title: "Open report", steps: ["Click"], confidence: "confirmed" }],
    });
    expect(write.memoryPath).toContain("skill-memory/bi-pf-relatorio-mensal-ideal/memory.json");

    const byFolder = await readSkillMemory(workspace, "bi-pf-relatorio-mensal-ideal");
    expect(byFolder.summary.procedureCount).toBe(1);
    const byFrontmatter = await readSkillMemory(workspace, "bi-pf-relatorio-mensal-IDEAL", {
      skillDir,
      checkSkillSource: true,
    });
    expect(byFrontmatter.summary.procedureCount).toBe(1);
    expect(byFrontmatter.summary.skillChanged).toBe(false);
    expect(byFrontmatter.document?.skillSource?.path).toBe(join(skillDir, "SKILL.md"));
  });

  test("renders stable markdown even when input JSON has unknown fields", async () => {
    await writeSkill("portal-skill");
    const dir = skillMemoryDirectory(workspace, "portal-skill");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "memory.json"), JSON.stringify({
      schemaVersion: 1,
      skill: "portal-skill",
      futureField: "kept",
      procedures: [{ title: "Report", steps: ["One"], confidence: "confirmed" }],
    }), "utf8");

    const loaded = await readSkillMemory(workspace, "portal-skill");
    expect(loaded.document?.procedures[0]?.title).toBe("Report");
    expect(renderSkillMemoryMarkdown(loaded.document!)).toContain("# Operational memory: portal-skill");
  });
});
