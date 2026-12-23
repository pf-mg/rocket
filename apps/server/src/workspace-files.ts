import { join } from "node:path";
import { serverRocketPaths, type RocketPaths } from "./rocket-paths.js";
import { openworkConfigDir, rocketWorkspacePaths } from "@openwork/paths";


export function openworkConfigPath(workspaceRoot: string): string {
  return rocketWorkspacePaths(workspaceRoot).config;
}

export function projectSkillsDir(workspaceRoot: string): string {
  return rocketWorkspacePaths(workspaceRoot).skills;
}

/** Global skills directory owned by the Rocket engine, never OpenCode/Claude folders. */
export function globalSkillsDir(paths: RocketPaths = serverRocketPaths()): string {
  return join(paths.engine.config, "opencode", "skills");
}

export function globalCommandsDir(paths: RocketPaths = serverRocketPaths()): string {
  return join(paths.engine.config, "opencode", "commands");
}

export function globalPluginsDir(paths: RocketPaths = serverRocketPaths()): string {
  return join(paths.engine.config, "opencode", "plugins");
}

export function projectCommandsDir(workspaceRoot: string): string {
  return rocketWorkspacePaths(workspaceRoot).commands;
}

export function projectPluginsDir(workspaceRoot: string): string {
  return rocketWorkspacePaths(workspaceRoot).plugins;
}

export function projectTemplatesDir(workspaceRoot: string): string {
  return rocketWorkspacePaths(workspaceRoot).templates;
}

export function projectTemplateDraftsDir(workspaceRoot: string): string {
  return rocketWorkspacePaths(workspaceRoot).templateDrafts;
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
