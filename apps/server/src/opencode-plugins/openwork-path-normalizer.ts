const TOOL_PATH_KEYS: Record<string, string[]> = {
  read: ["filePath", "path", "file"],
  write: ["filePath", "path", "file"],
  edit: ["filePath", "path", "file"],
  glob: ["path"],
  grep: ["path"],
  bash: ["workdir"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbsolutePath(value: string): boolean {
  return value.startsWith("/")
    || value.startsWith("\\\\")
    || /^[A-Za-z]:[\\/]/.test(value);
}

function comparableSegment(value: string): string {
  const normalized = value.normalize("NFC");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function alignPathToRoot(root: string, value: string): string {
  const rootSlashes = root.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!rootSlashes) return value;
  const rootSegments = rootSlashes.split("/");
  const targetSegments = value.replace(/\\/g, "/").split("/");
  if (targetSegments.length < rootSegments.length) return value;
  for (let index = 0; index < rootSegments.length; index += 1) {
    if (comparableSegment(rootSegments[index]!) !== comparableSegment(targetSegments[index]!)) {
      return value;
    }
  }
  if (targetSegments.length === rootSegments.length) {
    return root.replace(/[\\/]+$/, "");
  }
  const suffix = targetSegments.slice(rootSegments.length).join("/");
  return `${rootSlashes}/${suffix}`;
}

function alignPath(roots: string[], value: string): string {
  if (!value || /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  if (!isAbsolutePath(value)) return value;
  for (const root of roots) {
    const aligned = alignPathToRoot(root, value);
    if (aligned !== value) return aligned;
  }
  return value;
}

function alignRootOccurrences(root: string, value: string): string {
  const rootForm = root.replace(/[\\/]+$/, "");
  if (!rootForm) return value;
  const variants = new Set([rootForm.normalize("NFC"), rootForm.normalize("NFD")]);
  let result = value;
  for (const variant of variants) {
    if (!variant || variant === rootForm || !result.includes(variant)) continue;
    result = result.split(variant).join(rootForm);
  }
  return result;
}

export const OpenWorkPathNormalizer = async (
  input: { directory?: string; worktree?: string } = {},
) => {
  const roots = [input.directory, input.worktree]
    .filter((root): root is string => typeof root === "string" && root.trim().length > 0)
    .map((root) => root.trim());

  return {
    "tool.execute.before": async (
      hookInput: { tool: string },
      output: { args?: unknown },
    ): Promise<void> => {
      if (roots.length === 0) return;
      const tool = String(hookInput.tool ?? "").trim().toLowerCase();
      const keys = TOOL_PATH_KEYS[tool];
      if (!keys || !isRecord(output.args)) return;
      for (const key of keys) {
        const current = output.args[key];
        if (typeof current !== "string" || !current.trim()) continue;
        const aligned = alignPath(roots, current);
        if (aligned !== current) output.args[key] = aligned;
      }
      if (tool === "bash") {
        const command = output.args.command;
        if (typeof command === "string" && command) {
          let aligned = command;
          for (const root of roots) aligned = alignRootOccurrences(root, aligned);
          if (aligned !== command) output.args.command = aligned;
        }
      }
    },
  };
};
