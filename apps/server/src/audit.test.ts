import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveRocketPaths } from "@openwork/paths";
import { auditLogPath, readAuditEntries, readLastAudit, recordAudit, workspaceAuditLogPath } from "./audit.js";
import type { AuditEntry } from "./types.js";

const roots: string[] = [];

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "rocket-audit-"));
  roots.push(root);
  const paths = resolveRocketPaths({
    platform: process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux",
    env: {},
    homeDir: join(root, "home"),
    identity: "current",
    currentUserData: join(root, "rocket"),
  });
  return { root, workspace: join(root, "workspace"), paths };
}

afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

function entry(overrides: Partial<AuditEntry> = {}): AuditEntry {
  return { id: "a1", action: "test", target: "x", summary: "s", timestamp: 1, ...overrides } as AuditEntry;
}

describe("audit log paths", () => {
  test("audit files live inside Rocket folders", async () => {
    const { workspace, paths } = await fixture();
    expect(auditLogPath(paths, "ws1")).toBe(join(paths.serverState, "audit", "ws1.jsonl"));
    expect(paths.isRocketOwned(auditLogPath(paths, "ws1"))).toBe(true);
    expect(workspaceAuditLogPath(paths, workspace)).toBe(join(workspace, ".rocket", "audit", "audit.jsonl"));
  });

  test("records and reads entries through the given paths", async () => {
    const { workspace, paths } = await fixture();
    await recordAudit(workspace, entry({ id: "a1", workspaceId: "ws1" }), paths);
    await recordAudit(workspace, entry({ id: "a2", workspaceId: "ws1" }), paths);
    expect((await readLastAudit(workspace, "ws1", paths))?.id).toBe("a2");
    expect((await readAuditEntries(workspace, "ws1", 50, paths)).map((item) => item.id)).toEqual(["a2", "a1"]);
  });
});
