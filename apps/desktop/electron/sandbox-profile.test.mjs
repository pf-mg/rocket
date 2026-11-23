import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadSandboxProfile } from "./sandbox-profile.mjs";

test("reads the selected local workspace and derives private paths without changing the profile", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rocket-profile-"));
  try {
    const profile = path.join(root, "profile");
    const workspace = path.join(root, "workspace");
    const alias = path.join(root, "workspace-alias");
    await mkdir(profile);
    await mkdir(workspace);
    await symlink(workspace, alias, "dir");
    const saved = path.join(profile, "openwork-workspaces.json");
    const bytes = JSON.stringify({
      selectedId: "local",
      workspaces: [{ id: "remote", workspaceType: "remote" }, { id: "local", workspaceType: "local", path: alias }],
      providers: { untrusted: { package: "workspace-provider" } },
    });
    await writeFile(saved, bytes);
    const config = await loadSandboxProfile(profile);
    assert.equal(config.workspace, await realpath(workspace));
    assert.match(config.historyDir, /rocket-sandbox\/workspaces\/[0-9a-f]{64}\/history$/);
    assert.equal(path.dirname(config.historyDir), path.dirname(config.privateRoot));
    assert.deepEqual(config.providers, {});
    assert.equal(await readFile(saved, "utf8"), bytes);

    await rm(saved);
    await writeFile(path.join(profile, "workspace-state.json"), JSON.stringify({
      selectedWorkspaceId: "local", workspaces: [{ id: "local", path: workspace }],
    }));
    assert.deepEqual(await loadSandboxProfile(profile), config);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("requires an unambiguous local selection and rejects overlapping workspace and profile paths", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rocket-profile-"));
  try {
    const profile = path.join(root, "profile");
    await mkdir(profile);
    const saved = path.join(profile, "openwork-workspaces.json");
    const workspace = { id: "local", workspaceType: "local", path: root };
    await assert.rejects(loadSandboxProfile(profile), /não tem um workspace salvo/);
    await writeFile(saved, JSON.stringify({
      selectedId: "remote", workspaces: [workspace, { id: "remote", workspaceType: "remote", path: root }],
    }));
    await assert.rejects(loadSandboxProfile(profile), /requer um workspace local/);
    await writeFile(saved, JSON.stringify({ selectedId: "local", workspaces: [workspace, workspace] }));
    await assert.rejects(loadSandboxProfile(profile), /requer um workspace local/);
    await writeFile(saved, JSON.stringify({ selectedId: "local", workspaces: [workspace] }));
    await assert.rejects(loadSandboxProfile(profile), /separado do perfil/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
