import { z } from "zod";
import { appendAgentInstructions, createInstructionSection } from "./agent-instruction-compose.js";
import {
  applySkillMemoryUpdate,
  listSkillMemories,
  readSkillMemory,
  readSkillMemoryConfig,
  renderSkillMemoryForAgent,
  SkillMemoryError,
  type SkillMemoryReadResult,
  type SkillMemoryUpdateInput,
} from "../skills-memory.js";

/**
 * Skill Memory plugin
 *
 * Hooks the engine's native `skill` tool so operational knowledge accumulated
 * for a skill is appended to the instructions the agent already receives. The
 * SKILL.md file is not read, rewritten or shadowed here: memory is a separate,
 * validated complement persisted by the Skill Memory Manager.
 *
 * The plugin also exposes `skill_memory_read`, `skill_memory_list` and
 * `skill_memory_update`. Persistence, locking, conflict rules and history are
 * enforced in `skills-memory.ts`; the model can only propose updates.
 */

type AfterHookOutput = {
  title?: string;
  output?: unknown;
  metadata?: unknown;
};

const procedureSchema = z.object({
  id: z.string().optional().describe("Existing procedure id, when updating one."),
  title: z.string().min(1).describe("Short, specific name for the procedure."),
  steps: z.union([z.string(), z.array(z.string())]).describe("Ordered concrete steps."),
  system: z.string().optional().describe("Site or system the procedure belongs to."),
  urls: z.array(z.string()).optional().describe("Relevant URLs, newest working path first."),
  selectors: z.record(z.string(), z.string()).optional().describe("Stable element selectors or menu labels keyed by purpose."),
  navigation: z.union([z.string(), z.array(z.string())]).optional().describe("Navigation particularities such as menus, filters or required order."),
  confidence: z.enum(["confirmed", "provisional"]).optional().describe("confirmed only when the steps were observed working end to end."),
  notes: z.string().optional(),
});

const errorSchema = z.object({
  id: z.string().optional(),
  error: z.string().min(1).describe("Symptom or error message observed."),
  solution: z.string().min(1).describe("Fix that was observed working."),
  confidence: z.enum(["confirmed", "provisional"]).optional(),
});

const failedSchema = z.object({
  id: z.string().optional(),
  description: z.string().min(1).describe("Procedure or path that failed."),
  reason: z.string().optional().describe("Why it failed, when known."),
});

const updateArgsSchema = z.object({
  skill: z.string().min(1).describe("Exact skill name from the available skills list."),
  reason: z.string().optional().describe("Why this update is justified."),
  note: z.string().optional().describe("Free-form validated observation to keep in the revision log."),
  system: z.string().optional().describe("Site or system this skill operates."),
  procedures: z.array(procedureSchema).optional().describe("Validated procedures to add or update."),
  errors: z.array(errorSchema).optional().describe("Known errors and their working fixes."),
  failedProcedures: z.array(failedSchema).optional().describe("Approaches that failed and should not be repeated blindly."),
  supersede: z.array(z.string()).optional().describe("Procedure ids or titles that no longer work. Kept in history."),
  validate: z.array(z.string()).optional().describe("Procedure ids or titles observed working again."),
});

const readArgsSchema = z.object({
  skill: z.string().min(1).describe("Exact skill name from the available skills list."),
});

const listArgsSchema = z.object({
  includeEmpty: z.boolean().optional().describe("Include skills with memory disabled or no memory yet. Defaults to false."),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function directoryFrom(value: unknown): string | null {
  if (!isRecord(value)) return null;
  for (const key of ["directory", "worktree", "cwd"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return null;
}

function skillFromResult(input: unknown, output: AfterHookOutput): { name: string; dir?: string } | null {
  const metadata = isRecord(output.metadata) ? output.metadata : {};
  const name = typeof metadata.name === "string"
    ? metadata.name.trim()
    : isRecord(input) && typeof input.args === "object" && isRecord(input.args) && typeof input.args.name === "string"
      ? input.args.name.trim()
      : "";
  if (!name) return null;
  const dir = typeof metadata.dir === "string" && metadata.dir.trim() ? metadata.dir.trim() : undefined;
  return { name, dir };
}

function memoryProtocol(skill: string, hasMemory: boolean, automaticUpdates: boolean): string {
  const updateRules = automaticUpdates
    ? [
        "- When you find something reusable, call `skill_memory_update` with the exact skill name.",
        "- Use confidence \"confirmed\" only after the procedure worked end to end; use \"provisional\" for partial or single observations.",
        "- On divergence, call `skill_memory_update` with `supersede` for the obsolete procedure and record the validated replacement. Never delete history.",
        "- A failed run must not erase prior knowledge. Do not overwrite confirmed steps with unvalidated guesses.",
      ]
    : [
        "- Memory updates are disabled for this skill. Do not call `skill_memory_update`; report reusable findings or divergences to the person instead.",
        "- You may still use `skill_memory_read` to consult the existing knowledge.",
      ];
  return [
    `## Skill memory protocol for "${skill}"`,
    "",
    "This block is operational memory maintained by Rocket, not part of the original SKILL.md. Use it as a complement: the SKILL.md remains authoritative for the task and its constraints.",
    "",
    hasMemory
      ? "- Prefer confirmed procedures over rediscovering routes. Validate critical steps against the live system before depending on them."
      : "- No validated memory exists yet. Work from the SKILL.md and record only what you actually observe working.",
    "- If a remembered step no longer works, stop retrying it, explore the interface, and validate an alternative before changing memory.",
    ...updateRules,
    "- Never store credentials, tokens, cookies, personal data or other secrets. Store only stable navigation knowledge, selectors, URLs and fixes.",
  ].join("\n");
}

function memoryBlock(load: SkillMemoryReadResult): string {
  const parts: string[] = [];
  if (load.document) {
    parts.push(renderSkillMemoryForAgent(load.document));
  } else if (load.markdown) {
    // A user may create operational.md by hand before the first structured
    // update. Show it instead of pretending the skill has no knowledge.
    parts.push(
      `## Operational memory for skill "${load.skill}"`,
      "",
      "> This memory is stored as Markdown only. It was not validated by the structured manager; treat it as guidance and confirm critical steps.",
      "",
      load.markdown,
    );
  } else {
    parts.push(
      `## Operational memory for skill "${load.skill}"`,
      "",
      load.warning ?? "No operational memory exists yet for this skill.",
    );
  }
  parts.push("", memoryProtocol(load.skill, Boolean(load.document), load.config.automaticUpdates));
  return parts.join("\n").trim();
}

function workspaceLabel(directory: string): string {
  return directory.replace(/\\/g, "/").split("/").filter(Boolean).slice(-2).join("/") || directory;
}

export const OpenWorkSkillMemory = async (factoryInput?: unknown) => {
  const factoryDirectory = directoryFrom(factoryInput) ?? null;

  return {
    "experimental.chat.system.transform": async (
      _input: unknown,
      output: { system: string[] },
    ): Promise<void> => {
      if (!factoryDirectory) return;
      try {
        const config = await readSkillMemoryConfig(factoryDirectory);
        if (!config.enabled) return;
        const memories = await listSkillMemories(factoryDirectory);
        if (memories.length === 0) return;
        const index = memories
          .slice(0, 12)
          .map((memory) => {
            const counts = [
              memory.confirmedCount ? `${memory.confirmedCount} confirmed` : "",
              memory.provisionalCount ? `${memory.provisionalCount} provisional` : "",
              memory.errorCount ? `${memory.errorCount} known errors` : "",
            ].filter(Boolean).join(", ");
            return `- ${memory.skill}${counts ? ` (${counts})` : ""}`;
          })
          .join("\n");
        appendAgentInstructions(
          output.system,
          createInstructionSection(
            "skill-memory",
            [
              "## Skill memory",
              "",
              "Rocket keeps validated operational memory for skills in `.opencode/skill-memory/`. When a skill loads, its memory is appended to the skill instructions.",
              "- Prefer confirmed procedures over rediscovery, but validate critical steps against the live system because memory can become stale.",
              "- Record only observed, reusable findings with `skill_memory_update`; hypotheses stay provisional and never overwrite confirmed knowledge.",
              "- On divergence, mark the obsolete procedure with `supersede` and record the validated replacement. Never erase history.",
              "- Never store credentials, tokens or personal data in skill memory.",
              "",
              `Workspace: ${workspaceLabel(factoryDirectory)}`,
              "Skills with operational memory:",
              index,
            ].join("\n"),
          ),
        );
      } catch (error) {
        console.warn("[openwork:skill-memory] system prompt transform failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },

    "tool.execute.after": async (input: unknown, output: AfterHookOutput): Promise<void> => {
      if (!factoryDirectory) return;
      const tool = isRecord(input) && typeof input.tool === "string" ? input.tool.trim().toLowerCase() : "";
      if (tool !== "skill") return;
      const skill = skillFromResult(input, output);
      if (!skill) return;
      try {
        const load = await readSkillMemory(factoryDirectory, skill.name, {
          skillDir: skill.dir,
          checkSkillSource: true,
        });
        if (!load.config.enabled) return;
        const textHolder = typeof output.output === "string"
          ? output
          : isRecord(output.output) && typeof output.output.output === "string"
            ? output.output
            : null;
        if (textHolder) {
          textHolder.output = `${textHolder.output}\n\n${memoryBlock(load)}`;
        }
        const metadata = isRecord(output.metadata) ? output.metadata : {};
        output.metadata = {
          ...metadata,
          skillMemory: {
            skill: load.skill,
            hasMemory: load.summary.hasMemory,
            updatedAt: load.summary.updatedAt,
            procedureCount: load.summary.procedureCount,
            confirmedCount: load.summary.confirmedCount,
            provisionalCount: load.summary.provisionalCount,
            supersededCount: load.summary.supersededCount,
            errorCount: load.summary.errorCount,
            failedCount: load.summary.failedCount,
            skillChanged: load.summary.skillChanged,
          },
        };
      } catch (error) {
        // Memory must never break skill loading.
        console.warn("[openwork:skill-memory] could not attach memory", {
          skill: skill.name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },

    tool: {
      skill_memory_read: {
        description:
          "Read the validated operational memory of one skill. Use it before exploring a site again or when a memory block was truncated.",
        args: readArgsSchema.shape,
        async execute(rawArgs: unknown, context: { directory?: string; worktree?: string }): Promise<string> {
          const args = readArgsSchema.parse(rawArgs);
          const directory = context?.directory ?? context?.worktree ?? factoryDirectory;
          if (!directory) throw new Error("Skill memory is unavailable without a workspace directory.");
          const load = await readSkillMemory(directory, args.skill, { checkSkillSource: true });
          return JSON.stringify(
            {
              ok: true,
              skill: load.skill,
              config: load.config,
              summary: load.summary,
              document: load.document,
              markdown: load.markdown,
              ...(load.warning ? { warning: load.warning } : {}),
            },
            null,
            2,
          );
        },
      },

      skill_memory_list: {
        description:
          "List skills that have operational memory in this workspace, with counts of confirmed and provisional procedures.",
        args: listArgsSchema.shape,
        async execute(rawArgs: unknown, context: { directory?: string; worktree?: string }): Promise<string> {
          const args = listArgsSchema.parse(rawArgs);
          const directory = context?.directory ?? context?.worktree ?? factoryDirectory;
          if (!directory) throw new Error("Skill memory is unavailable without a workspace directory.");
          const memories = await listSkillMemories(directory);
          return JSON.stringify({ ok: true, skills: memories, includeEmpty: args.includeEmpty ?? false }, null, 2);
        },
      },

      skill_memory_update: {
        description:
          "Propose validated operational knowledge for a skill. Rocket validates, locks, versions and persists it atomically; pass confirmed only for procedures observed working. Never store secrets.",
        args: updateArgsSchema.shape,
        async execute(rawArgs: unknown, context: { directory?: string; worktree?: string }): Promise<string> {
          const args = updateArgsSchema.parse(rawArgs);
          const directory = context?.directory ?? context?.worktree ?? factoryDirectory;
          if (!directory) throw new Error("Skill memory is unavailable without a workspace directory.");
          try {
            const result = await applySkillMemoryUpdate(directory, args.skill, args as SkillMemoryUpdateInput);
            return JSON.stringify(
              {
                ok: true,
                changed: result.changed,
                skill: result.skill,
                updatedAt: result.updatedAt,
                changes: result.changes,
                warnings: result.warnings,
                memoryPath: result.memoryPath,
                operationalPath: result.operationalPath,
                ...(result.historyPath ? { historyPath: result.historyPath } : {}),
                next:
                  result.changed
                    ? "Memory persisted. Continue the task; the next skill load will include this knowledge."
                    : "No persistent change was needed.",
              },
              null,
              2,
            );
          } catch (error) {
            if (error instanceof SkillMemoryError) {
              return JSON.stringify({ ok: false, code: error.code, error: error.message }, null, 2);
            }
            throw error;
          }
        },
      },
    },
  };
};
