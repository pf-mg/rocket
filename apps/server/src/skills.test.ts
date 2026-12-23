import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deleteSkill, listSkills, renderSkillContentForResponse } from "./skills.js";
import { exists } from "./utils.js";

let workspace: string;

async function writeSkill(dir: string, name: string) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: Test skill ${name}\n---\n\nBody\n`, "utf8");
}

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "openwork-skills-"));
  await mkdir(join(workspace, ".git"), { recursive: true });
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe("deleteSkill", () => {
  test("deletes a flat skill", async () => {
    const dir = join(workspace, ".opencode", "skills", "flat-skill");
    await writeSkill(dir, "flat-skill");
    await deleteSkill(workspace, "flat-skill");
    expect(await exists(dir)).toBe(false);
  });

  test("deletes a plugin-namespaced (nested) skill", async () => {
    // Marketplace plugin bundles install skills under skills/<plugin>/<name>/
    const dir = join(workspace, ".opencode", "skills", "bio-research-plugin", "instrument-data-to-allotrope");
    await writeSkill(dir, "instrument-data-to-allotrope");

    const listed = await listSkills(workspace, false);
    expect(listed.map((s) => s.name)).toContain("instrument-data-to-allotrope");

    await deleteSkill(workspace, "instrument-data-to-allotrope");
    expect(await exists(dir)).toBe(false);
  });

  test("404s for unknown skills", async () => {
    await expect(deleteSkill(workspace, "does-not-exist")).rejects.toThrow("Skill not found");
  });
});

describe("listSkills", () => {
  test("discovers global skills from the Rocket engine config root and preserves frontmatter case", async () => {
    const rocketRoot = await mkdtemp(join(tmpdir(), "rocket-app-root-"));
    const skillDir = join(rocketRoot, "engine", "config", "opencode", "skills", "rocket-upper-skill");
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      join(skillDir, "SKILL.md"),
      "---\nname: xdg-upper-SKILL\ndescription: Rocket global skill\n---\n\nBody\n",
      "utf8",
    );
    const previousAppRoot = process.env.ROCKET_APP_ROOT;
    process.env.ROCKET_APP_ROOT = rocketRoot;
    try {
      const listed = await listSkills(workspace, true);
      const item = listed.find((skill) => skill.name === "xdg-upper-SKILL");
      expect(item?.path).toBe(join(skillDir, "SKILL.md"));
      expect(item?.scope).toBe("global");
    } finally {
      if (previousAppRoot === undefined) delete process.env.ROCKET_APP_ROOT;
      else process.env.ROCKET_APP_ROOT = previousAppRoot;
      await rm(rocketRoot, { recursive: true, force: true });
    }
  });

  test("ignores legacy OpenCode, Claude Code and user agents folders", async () => {
    const home = await mkdtemp(join(tmpdir(), "rocket-legacy-home-"));
    const rocketRoot = join(home, "Rocket");
    const previous = {
      appRoot: process.env.ROCKET_APP_ROOT,
      home: process.env.HOME,
      xdg: process.env.XDG_CONFIG_HOME,
      opencodeDir: process.env.OPENCODE_CONFIG_DIR,
    };
    process.env.ROCKET_APP_ROOT = rocketRoot;
    process.env.HOME = home;
    process.env.XDG_CONFIG_HOME = join(home, "xdg");
    delete process.env.OPENCODE_CONFIG_DIR;
    try {
      const dirs = [
        join(home, ".config", "opencode", "skills", "legacy-opencode"),
        join(home, ".claude", "skills", "legacy-claude"),
        join(home, ".agents", "skills", "legacy-agents"),
        join(home, ".agent", "skills", "legacy-agent"),
        join(home, "xdg", "opencode", "skills", "legacy-xdg"),
        join(workspace, ".claude", "skills", "legacy-project-claude"),
      ];
      for (const dir of dirs) {
        await mkdir(dir, { recursive: true });
        const name = dir.split("/").at(-1) ?? "skill";
        await writeFile(
          join(dir, "SKILL.md"),
          `---\nname: ${name}\ndescription: Legacy skill\n---\n\nBody\n`,
          "utf8",
        );
      }
      const listed = await listSkills(workspace, true);
      expect(listed.map((skill) => skill.name)).toEqual([]);
    } finally {
      if (previous.appRoot === undefined) delete process.env.ROCKET_APP_ROOT;
      else process.env.ROCKET_APP_ROOT = previous.appRoot;
      if (previous.home === undefined) delete process.env.HOME;
      else process.env.HOME = previous.home;
      if (previous.xdg === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = previous.xdg;
      if (previous.opencodeDir !== undefined) process.env.OPENCODE_CONFIG_DIR = previous.opencodeDir;
      await rm(home, { recursive: true, force: true });
    }
  });
  test("returns skills with malformed YAML frontmatter as visible errors", async () => {
    const validDir = join(workspace, ".opencode", "skills", "valid-skill");
    await writeSkill(validDir, "valid-skill");

    const invalidDir = join(workspace, ".opencode", "skills", "invalid-skill");
    await mkdir(invalidDir, { recursive: true });
    const invalidContent = `---\nname: invalid-skill\ndescription: Use when searching the web, looking up facts, researching technology: trends\n---\n\nBody\n`;
    await writeFile(
      join(invalidDir, "SKILL.md"),
      invalidContent,
      "utf8",
    );

    const originalWarn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      const listed = await listSkills(workspace, false);
      const names = listed.map((skill) => skill.name);
      const invalid = listed.find((skill) => skill.name === "invalid-skill");

      expect(names).toContain("valid-skill");
      expect(names).toContain("invalid-skill");
      expect(invalid?.description.startsWith("ERROR: Invalid skill frontmatter")).toBe(true);
      expect(invalid?.error).toContain("Nested mappings are not allowed");
      expect(invalid ? renderSkillContentForResponse(invalid, invalidContent) : "").toContain("ERROR: This skill has invalid YAML frontmatter");
      expect(invalid ? renderSkillContentForResponse(invalid, invalidContent) : "").toContain(invalidContent);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.[0]).toBe("[openwork:skills] Found invalid skill frontmatter");
    } finally {
      console.warn = originalWarn;
    }
  });
});
