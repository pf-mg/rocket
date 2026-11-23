import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

async function readWorkspaceProfile(profile) {
  for (const name of ["openwork-workspaces.json", "workspace-state.json"]) {
    try {
      return JSON.parse(await readFile(path.join(profile, name), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  throw new Error("O perfil local do Rocket ainda não tem um workspace salvo.");
}

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

export async function loadSandboxProfile(userData) {
  const state = await readWorkspaceProfile(userData);
  const entries = Array.isArray(state?.workspaces) ? state.workspaces : [];
  const selected = state?.selectedId || state?.selectedWorkspaceId || state?.activeId;
  const matches = selected ? entries.filter(entry => entry?.id === selected) : entries;
  const [entry] = matches;
  if (matches.length !== 1 || !entry || typeof entry.path !== "string" || !path.isAbsolute(entry.path) ||
      (entry.workspaceType != null && entry.workspaceType !== "local") ||
      entry.remoteType || entry.baseUrl || entry.openworkHostUrl) {
    throw new Error("O sandbox obrigatório requer um workspace local selecionado no perfil do Rocket.");
  }

  const workspace = await realpath(entry.path);
  if (!(await stat(workspace)).isDirectory()) throw new Error("O workspace local precisa ser um diretório.");
  const profile = await realpath(userData);
  if (isWithin(workspace, profile) || isWithin(profile, workspace)) {
    throw new Error("O workspace local precisa ficar separado do perfil do Rocket.");
  }
  const key = createHash("sha256").update(workspace).digest("hex");
  const root = path.join(profile, "rocket-sandbox", "workspaces", key);
  return { workspace, privateRoot: path.join(root, "private"), historyDir: path.join(root, "history"), providers: {} };
}
