import { join } from "node:path";
import { openworkConfigDir, resolveWorkspaceOpencodeConfigPath } from "@openwork/paths";

export function opencodeConfigPath(workspaceRoot: string): string {
  return resolveWorkspaceOpencodeConfigPath(workspaceRoot);
}

export function openworkConfigPath(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "openwork.json");
}

export function projectSkillsDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "skills");
}

export function projectCommandsDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "commands");
}

export function projectPluginsDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "plugins");
}

export function projectTemplatesDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "templates");
}

export function projectTemplateDraftsDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "openwork", "template-drafts");
}

/** Host-wide document templates, shared across local workspaces. */
export function globalTemplatesDir(): string {
  return join(openworkConfigDir(), "templates");
}

export function globalTemplateDraftsDir(): string {
  return join(openworkConfigDir(), "template-drafts");
}

export function projectTemplateBackupsDir(workspaceRoot: string): string {
  return join(projectTemplateDraftsDir(workspaceRoot), ".backups");
}

export function globalTemplateBackupsDir(): string {
  return join(globalTemplateDraftsDir(), ".backups");
}
