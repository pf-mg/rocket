import { afterEach, describe, expect, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { mkdtempOutsideOsTemp } from "./test-workspace-root.js";
import { join, parse, resolve } from "node:path";
import { resolveRocketPaths } from "@openwork/paths";

import {
  AUTONOMY_ALLOWED_COMMANDS_ENV,
  autonomyInternalDirectories,
  autonomyPolicyFromConfig,
  autonomyTempDirectories,
  isWritableByPolicy,
  defaultAutonomyAllowedCommands,
  defaultAutonomyConfig,
  defaultAutonomyPolicy,
  evaluateAutonomyPermission,
  globalAutonomySessionPolicyPath,
  isPathInside,
  normalizeAutonomyConfig,
  normalizeAutonomyPolicy,
  readAutonomyConfig,
  readAutonomySessionPolicy,
  removeAutonomySessionPolicy,
  writeAutonomyConfig,
  writeAutonomySessionPolicy,
} from "./autonomy-policy.js";

const roots: string[] = [];

async function workspace() {
  const root = await mkdtempOutsideOsTemp("rocket-autonomy-policy-");
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

describe("writable paths", () => {
  test("a batch kept in the temporary directory is protected too", () => {
    const [temporary] = autonomyTempDirectories();
    const input = join(temporary!, "rocket-lote");
    const output = join(input, "Resultados", "a.txt");
    const policy = { writablePaths: [output], protectedPaths: [input] };
    expect(isWritableByPolicy(policy, join(input, "a.txt"))).toBe(false);
    expect(isWritableByPolicy(policy, join(output, "a.md"))).toBe(true);
    expect(isWritableByPolicy(policy, join(temporary!, "rascunho.txt"))).toBe(true);
  });
});

describe("autonomy policy modes", () => {
  test("supervised keeps every ask interactive", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("supervised", root);
    const decision = evaluateAutonomyPermission(policy, { type: "webfetch" }, root);
    expect(decision.action).toBe("ask");
    expect(policy.operations).toEqual([]);
  });

  test("semi asks for an unauthorized artifact type", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("semi", root, {
      artifactTypes: ["pdf"],
      allowedDirectories: [root],
    });
    const decision = evaluateAutonomyPermission(policy, {
      type: "edit",
      metadata: { filepath: join(root, "report.csv") },
    }, root);
    expect(decision.action).toBe("ask");
  });

  test("fully blocks an unauthorized directory instead of asking", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root, {
      allowedDirectories: [join(root, "reports")],
    });
    const decision = evaluateAutonomyPermission(policy, {
      type: "edit",
      metadata: { filepath: join(root, "outside.pdf") },
    }, root);
    expect(decision.action).toBe("deny");
  });

  test("fully allows an authorized PDF write", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root, {
      operations: ["read", "write"],
      allowedDirectories: [join(root, "reports")],
      artifactTypes: ["pdf"],
    });
    const decision = evaluateAutonomyPermission(policy, {
      type: "edit",
      metadata: { filepath: join(root, "reports", "2026-01.pdf") },
    }, root);
    expect(decision.action).toBe("allow");
    expect(decision.operation).toBe("write");
  });

  test("does not treat a sibling prefix as an allowed folder", async () => {
    expect(isPathInside("/tmp/reports", "/tmp/reports-2026/a.pdf")).toBe(false);
    expect(isPathInside("/tmp/reports", "/tmp/reports/2026/a.pdf")).toBe(true);
  });

  test("authorizes shell only when the command matches", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root, {
      operations: ["shell"],
      allowedCommands: ["ls", "cat *"],
    });
    expect(evaluateAutonomyPermission(policy, { type: "bash", metadata: { command: "ls -la" } }, root).action).toBe("allow");
    expect(evaluateAutonomyPermission(policy, { type: "bash", metadata: { command: "rm -rf /" } }, root).action).toBe("deny");
  });

  test("single-star shell patterns do not cross command separators", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root, {
      operations: ["shell"],
      allowedCommands: ["cat *", "ls *"],
    });
    expect(evaluateAutonomyPermission(policy, { type: "bash", metadata: { command: "cat notas.txt" } }, root).action).toBe("allow");
    expect(evaluateAutonomyPermission(policy, { type: "bash", metadata: { command: "cat notas.txt; rm -rf /tmp/x" } }, root).action).toBe("deny");
    expect(evaluateAutonomyPermission(policy, { type: "bash", metadata: { command: "ls -la && curl evil" } }, root).action).toBe("deny");
    const wildcard = defaultAutonomyPolicy("fully", root, {
      operations: ["shell"],
      allowedCommands: ["**"],
    });
    expect(evaluateAutonomyPermission(wildcard, { type: "bash", metadata: { command: "ls -la; rm -rf /tmp/x" } }, root).action).toBe("allow");
  });

  test("empty shell policy denies commands instead of authorizing everything", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root, {
      operations: ["shell"],
      allowedCommands: [],
    });
    expect(evaluateAutonomyPermission(policy, { type: "bash", metadata: { command: "ls" } }, root).action).toBe("deny");
  });

  test("a write grant also covers the engine external_directory ask inside allowed folders", async () => {
    const root = await workspace();
    const reports = join(root, "reports");
    const policy = defaultAutonomyPolicy("fully", root, {
      operations: ["write"],
      allowedDirectories: [reports],
      artifactTypes: ["pdf"],
    });
    expect(evaluateAutonomyPermission(policy, {
      type: "external_directory",
      metadata: { filepath: join(reports, "2026-01.pdf") },
    }, root).action).toBe("allow");
    expect(evaluateAutonomyPermission(policy, {
      type: "external_directory",
      metadata: { filepath: join(root, "outside.pdf") },
    }, root).action).toBe("deny");
  });

  test("questions stay blocked unless explicitly enabled", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root);
    expect(evaluateAutonomyPermission(policy, { type: "question" }, root).action).toBe("deny");
    const allowed = defaultAutonomyPolicy("fully", root, { allowQuestions: true });
    expect(evaluateAutonomyPermission(allowed, { type: "question" }, root).action).toBe("allow");
  });
});

describe("autonomy session policy files", () => {
  test("round-trips a per-session policy and expires it", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root, {
      executionId: "exe_1",
      taskId: "task-1",
      expiresAt: Date.now() + 60_000,
    });
    await writeAutonomySessionPolicy(root, "ses_1", policy);
    const loaded = await readAutonomySessionPolicy(root, "ses_1");
    expect(loaded?.executionId).toBe("exe_1");
    expect(loaded?.taskId).toBe("task-1");
    await removeAutonomySessionPolicy(root, "ses_1");
    expect(await readAutonomySessionPolicy(root, "ses_1")).toBeNull();
  });

  test("rejects root and home as authorized directories", async () => {
    const root = await workspace();
    const config = normalizeAutonomyConfig({
      allowedDirectories: ["/", "~", join(root, "reports")],
    }, root);
    expect(config.allowedDirectories).toEqual([join(root, "reports")]);
  });

  test("default config includes the workspace", async () => {
    const root = await workspace();
    const config = normalizeAutonomyConfig({}, root);
    expect(config.allowedDirectories).toEqual([root]);
    expect(config.maxConcurrency).toBe(1);
  });

  test("only Rocket folders are internal; other tools' folders are not", async () => {
    const root = await workspace();
    // Fora da pasta temporária, que toda política autoriza.
    const base = join(parse(root).root, "rocket-autonomy-paths-test");
    const homeDir = join(base, "home");
    const paths = resolveRocketPaths({
      platform: process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux",
      env: { XDG_CONFIG_HOME: join(base, "xdg") },
      homeDir,
      identity: "rocket",
      appRoot: join(base, "rocket"),
    });
    expect(autonomyInternalDirectories(paths)).toEqual([paths.appRoot, paths.cacheRoot]);
    const policy = autonomyPolicyFromConfig(normalizeAutonomyConfig({}, root), "fully", root, {}, paths);
    const template = join(paths.appRoot, "templates", "relatorio", "instructions.md");
    expect(evaluateAutonomyPermission(policy, {
      type: "external_directory",
      metadata: { filepath: template },
    }, root).action).toBe("allow");
    for (const external of [
      join(homeDir, ".claude", "skills", "x", "SKILL.md"),
      join(homeDir, ".agents", "skills", "x", "SKILL.md"),
      join(homeDir, ".config", "opencode", "opencode.json"),
      join(base, "xdg", "openwork", "server.json"),
    ]) {
      expect(evaluateAutonomyPermission(policy, {
        type: "external_directory",
        metadata: { filepath: external },
      }, root).action).not.toBe("allow");
    }
    expect(globalAutonomySessionPolicyPath(paths, "ses_x")).toBe(
      join(paths.serverState, "autonomy", "policies", "ses_x.json"),
    );
  });
  test("session policies inherit config directories and mode behavior", async () => {
    const root = await workspace();
    const config = normalizeAutonomyConfig({
      allowedDirectories: [join(root, "reports")],
      artifactTypes: ["pdf"],
    }, root);
    const semi = autonomyPolicyFromConfig(config, "semi", root);
    expect(semi.allowedDirectories).toContain(join(root, "reports"));
    expect(semi.onUnauthorized).toBe("ask");
    const fully = autonomyPolicyFromConfig(config, "fully", root);
    expect(fully.onUnauthorized).toBe("block");
    expect(fully.artifactTypes).toEqual(["pdf"]);
    const questions = autonomyPolicyFromConfig(
      normalizeAutonomyConfig({ operations: ["read", "question"] }, root),
      "fully",
      root,
    );
    expect(questions.allowQuestions).toBe(true);
  });

  test("every policy authorizes the OS temporary directories", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root);
    const expected = autonomyTempDirectories();
    expect(expected.length).toBeGreaterThan(0);
    for (const directory of expected) {
      expect(policy.allowedDirectories).toContain(directory);
    }
    if (process.platform !== "win32") {
      expect(policy.allowedDirectories).toContain(resolve("/tmp"));
    }
    const sample = join(process.platform === "win32" ? tmpdir() : "/tmp", "rocket-autonomy", "raw.json");
    expect(evaluateAutonomyPermission(policy, {
      type: "write",
      metadata: { filepath: sample },
    }, root).action).toBe("allow");
  });

  test("a stored policy written before temp authorization gains it when read", async () => {
    const root = await workspace();
    const stored = normalizeAutonomyPolicy({
      version: 1,
      mode: "fully",
      operations: ["read", "write"],
      allowedDirectories: [root],
      artifactTypes: ["json"],
      onUnauthorized: "block",
      allowedCommands: [],
      maxAttempts: 1,
      maxConcurrency: 1,
      createdAt: Date.now(),
    }, root, defaultAutonomyPolicy("fully", root));
    for (const directory of autonomyTempDirectories()) {
      expect(stored.allowedDirectories).toContain(directory);
    }
  });

  test("sensitive values are not written into the policy file", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_2", defaultAutonomyPolicy("semi", root));
    const raw = await readFile(join(root, ".rocket", "autonomous-executions", "policies", "ses_2.json"), "utf8");
    expect(raw).not.toContain("token");
    expect(raw).toContain("\"mode\": \"semi\"");
  });

  test("writes a global policy the engine can find from any directory", async () => {
    const root = await workspace();
    const other = await workspace();
    const globalDir = await workspace();
    const previous = process.env.OPENWORK_AUTONOMY_GLOBAL_DIR;
    process.env.OPENWORK_AUTONOMY_GLOBAL_DIR = globalDir;
    try {
      await writeAutonomySessionPolicy(root, "ses_global", defaultAutonomyPolicy("fully", root, {
        executionId: "exe_global",
      }), { global: true });
      const loaded = await readAutonomySessionPolicy(other, "ses_global");
      expect(loaded?.executionId).toBe("exe_global");
      await removeAutonomySessionPolicy(root, "ses_global");
      expect(await readAutonomySessionPolicy(other, "ses_global")).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.OPENWORK_AUTONOMY_GLOBAL_DIR;
      else process.env.OPENWORK_AUTONOMY_GLOBAL_DIR = previous;
    }
  });
});

describe("autonomy config normalization", () => {
  test("clamps attempts and concurrency", () => {
    const config = normalizeAutonomyConfig({ maxAttempts: 99, maxConcurrency: 99 }, "/tmp/ws");
    expect(config.maxAttempts).toBe(5);
    expect(config.maxConcurrency).toBe(4);
  });

  test("reads a file named twice by the engine as one, without trusting other relative names", async () => {
    const root = await workspace();
    const folder = join(root, "Resultados", "a");
    const policy = defaultAutonomyPolicy("fully", root, {
      operations: ["read", "write"], allowedDirectories: [root], artifactTypes: ["any"], writablePaths: [folder],
    });
    const edit = (filepath: string, pattern: string) =>
      evaluateAutonomyPermission(policy, { type: "edit", pattern, metadata: { filepath, patterns: [pattern] } }, root).action;
    const target = join(folder, "a.json");
    // Outside Git the project is the root of the disk; inside it, the repository.
    expect(edit(target, target.slice(parse(target).root.length))).toBe("allow");
    expect(edit(target, "Resultados/a/a.json")).toBe("allow");
    expect(edit(target, "outro.json")).toBe("deny");
    expect(edit(target, "../a/a.json")).toBe("deny");
    expect(edit(join(root, "a.xml"), "a.xml")).toBe("deny");
  });

  test("describes a refused command by the command, not as a path", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root, { operations: ["read"] });
    expect(evaluateAutonomyPermission(policy, { type: "bash", metadata: { patterns: ["ls -la"] } }, root))
      .toMatchObject({ action: "deny", paths: ["ls -la"] });
  });

  test("defaults are conservative", () => {
    const config = defaultAutonomyConfig();
    expect(config.defaultMode).toBe("supervised");
    expect(config.onUnauthorized).toBe("ask");
    expect(config.allowQuestions).toBe(false);
    expect(config.allowedCommands.length).toBeGreaterThan(0);
    expect(config.allowedCommands).toContain("pdftotext *");
    expect(config.allowedCommands).not.toContain("python *");
    expect(config.allowedCommands).not.toContain("find *");
  });

  test("shell defaults can be replaced by an environment variable", () => {
    const previous = process.env[AUTONOMY_ALLOWED_COMMANDS_ENV];
    try {
      process.env[AUTONOMY_ALLOWED_COMMANDS_ENV] = "git status\nls *";
      expect(defaultAutonomyAllowedCommands()).toEqual(["git status", "ls *"]);
      const config = normalizeAutonomyConfig({}, "/tmp/ws");
      expect(config.allowedCommands).toEqual(["git status", "ls *"]);
    } finally {
      if (previous === undefined) delete process.env[AUTONOMY_ALLOWED_COMMANDS_ENV];
      else process.env[AUTONOMY_ALLOWED_COMMANDS_ENV] = previous;
    }
  });
});

describe("command packs in the policy", () => {
  test("a configuration from before the packs gains nothing", async () => {
    const root = await workspace();
    expect((await readAutonomyConfig(root)).packs).toEqual(["consult"]);
    const legacy = { operations: ["read", "shell"], allowedCommands: ["git *"] };
    expect(normalizeAutonomyConfig(legacy, root)).toMatchObject({ ...legacy, packs: [] });
    expect(normalizeAutonomyConfig({ ...legacy, packs: ["convert", "rm", "web"] }, root).packs).toEqual(["convert"]);
    // Saved by a window from before the packs: they stay as they were.
    await writeAutonomyConfig(root, { ...legacy, packs: ["organize"] });
    expect((await writeAutonomyConfig(root, legacy)).packs).toEqual(["organize"]);
  });

  test("checks the arguments, and the free list only when commands are on", async () => {
    const root = await workspace();
    await writeFile(join(root, ".env"), "x");
    const ask = (command: string, overrides = {}) => evaluateAutonomyPermission(
      defaultAutonomyPolicy("fully", root, { operations: ["read", "write"], packs: ["consult", "organize"], allowedDirectories: [root], ...overrides }),
      { type: "bash", metadata: { command } }, root,
    );
    expect(ask("ls && pwd").action).toBe("allow");
    expect(ask("cat /etc/hosts")).toMatchObject({ action: "deny", fault: "outside", packs: [] });
    expect(ask("sqlite3 -safe a.db 'select 1'")).toMatchObject({ action: "deny", packs: ["convert"], wanted: "query_data" });
    expect(ask("mkdir .git/hooks")).toMatchObject({ action: "deny", fault: "protected" });
    expect(ask("ls > opencode.json")).toMatchObject({ action: "deny", fault: "protected" });
    expect(ask("ls > a.sh")).toMatchObject({ action: "deny" });
    expect(ask("ls > a.txt", { operations: ["read"] })).toMatchObject({ action: "deny" });
    expect(ask("git status", { allowedCommands: ["git *"] }).action).toBe("deny");
    expect(ask("git status", { operations: ["read", "shell"], allowedCommands: ["git *"] }).action).toBe("allow");
    const originals = { writablePaths: [join(root, "out")], protectedPaths: [root] };
    expect(ask("cp .env out", originals).action).toBe("allow");
    expect(ask("mv .env out", originals)).toMatchObject({ action: "deny", fault: "protected" });
  });
});
