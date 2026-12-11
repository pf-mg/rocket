import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AUTONOMY_ALLOWED_COMMANDS_ENV,
  autonomyPolicyFromConfig,
  defaultAutonomyAllowedCommands,
  defaultAutonomyConfig,
  defaultAutonomyPolicy,
  evaluateAutonomyPermission,
  isPathInside,
  normalizeAutonomyConfig,
  readAutonomySessionPolicy,
  removeAutonomySessionPolicy,
  writeAutonomySessionPolicy,
} from "./autonomy-policy.js";

const roots: string[] = [];

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "rocket-autonomy-policy-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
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

  test("session policies inherit config directories and mode behavior", async () => {
    const root = await workspace();
    const config = normalizeAutonomyConfig({
      allowedDirectories: [join(root, "reports")],
      artifactTypes: ["pdf"],
    }, root);
    const semi = autonomyPolicyFromConfig(config, "semi", root);
    expect(semi.allowedDirectories).toEqual([join(root, "reports")]);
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

  test("sensitive values are not written into the policy file", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_2", defaultAutonomyPolicy("semi", root));
    const raw = await readFile(join(root, ".opencode", "autonomous-executions", "policies", "ses_2.json"), "utf8");
    expect(raw).not.toContain("token");
    expect(raw).toContain("\"mode\": \"semi\"");
  });
});

describe("autonomy config normalization", () => {
  test("clamps attempts and concurrency", () => {
    const config = normalizeAutonomyConfig({ maxAttempts: 99, maxConcurrency: 99 }, "/tmp/ws");
    expect(config.maxAttempts).toBe(5);
    expect(config.maxConcurrency).toBe(4);
  });

  test("defaults are conservative", () => {
    const config = defaultAutonomyConfig();
    expect(config.defaultMode).toBe("semi");
    expect(config.onUnauthorized).toBe("ask");
    expect(config.allowQuestions).toBe(false);
    expect(config.allowedCommands.length).toBeGreaterThan(0);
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
