const ALLOWED_TOOLS = new Set([
  "read",
  "write",
  "edit",
  "glob",
  "grep",
  "todowrite",
  "todoread",
  "openwork_pdf_pages",
]);

const PATH_TOOLS = new Set(["read", "write", "edit", "glob", "grep", "openwork_pdf_pages"]);
const DESIGNER_PROMPT_MARKER = "Rocket document-template designer";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPath(args: unknown): string | null {
  if (!isRecord(args)) return null;
  for (const key of ["filePath", "path", "file", "filename", "directory", "pdf_path"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+/g, "/");
}

function isTemplateDraftPath(value: string): boolean {
  const normalized = normalizePath(value);
  if (normalized.includes("\u0000")) return false;
  const segments = normalized.split("/");
  if (segments.includes("..")) return false;
  return segments.includes("template-drafts");
}

/**
 * Hard fence for the template-designer agent. The plugin is loaded into the
 * shared engine, so it must only enforce rules for sessions whose system
 * prompt is the designer prompt. Normal OpenWork sessions keep their full
 * toolset. The permission config narrows read/edit as a second layer.
 */
export const OpenWorkTemplateStudio = async () => {
  const designerSessions = new Set<string>();
  return {
    "experimental.chat.system.transform": async (
      input: { sessionID?: string },
      output: { system: string[] },
    ): Promise<void> => {
      const sessionId = input.sessionID?.trim();
      if (!sessionId) return;
      if (output.system.some((entry) => entry.includes(DESIGNER_PROMPT_MARKER))) {
        designerSessions.add(sessionId);
      }
    },
    "tool.execute.before": async (
      input: { tool: string; sessionID: string; callID: string },
      output: { args?: unknown },
    ): Promise<void> => {
      if (!designerSessions.has(input.sessionID)) return;
      const tool = String(input.tool ?? "").trim().toLowerCase();
      if (!ALLOWED_TOOLS.has(tool)) {
        throw new Error(
          `Tool "${tool}" is disabled in Template Studio. Use read, write, edit, glob or grep inside the draft.`,
        );
      }
      if (!PATH_TOOLS.has(tool)) return;
      const path = readPath(output.args);
      if (!path) {
        throw new Error(`Template Studio ${tool} requires an explicit path inside the draft.`);
      }
      if (!isTemplateDraftPath(path)) {
        throw new Error("Template Studio tools may only access paths inside template-drafts.");
      }
      if (tool === "read" && normalizePath(path).toLowerCase().endsWith(".pdf")) {
        throw new Error(
          "Use openwork_pdf_pages for PDF references with the absolute pdf_path and at most 4 pages per call. Reading a PDF directly exhausts the model output budget.",
        );
      }
    },
  };
};
