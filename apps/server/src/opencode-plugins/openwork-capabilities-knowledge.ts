import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { appendAgentInstructions, createInstructionSection } from "./agent-instruction-compose.js";

/**
 * Rocket Capabilities Knowledge Plugin
 *
 * Injects Rocket-specific operating knowledge into the agent's system prompt
 * and exposes the bundled user documentation as tools, so the agent can answer
 * "how do I ... in Rocket?" from the same articles shown in the in-app help
 * center and on the public site.
 *
 * The docs live in docs/usuario/<locale>/<section>/<slug>.md and are copied
 * into the packaged app as Resources/rocket-docs.
 */

export function automationRuntimeKnowledge(): string {
  const rules = [
    "Rocket has first-class Automations for recurring work. Desktop Automations run through the signed-in desktop runner and stop running while the app is offline.",
    "Use listAutomations/getAutomation and listAutomationRuns/getAutomationRun for live state and run receipts. Use updateAutomation, activateAutomation/deactivateAutomation, runAutomationNow, cancelAutomationRun, and archiveAutomation only when the person asks for those actions.",
    "Deactivating an Automation stops future runs but does not cancel a run already in progress.",
    "Schedules are once, daily, or weekly with an IANA timezone; there is no interval schedule or sub-daily cadence. When the person names no zone, use the user's time zone stated in this prompt.",
    "For new recurring work from a Desktop chat, use openwork_execute id automation.propose so the person can review and create it in the app. Never write a cron entry, launchd/systemd unit, Task Scheduler job, or workspace script as a substitute for a Rocket Automation.",
  ];
  return rules.map((line) => `- ${line}`).join("\n");
}

const ROCKET_CAPABILITIES_KNOWLEDGE = `You are running inside Rocket.

Rocket is an institutional, local-first desktop harness for AI agents, built on the open-source OpenWork core. For Rocket product questions, use rocket_docs_search and rocket_docs_read as the first source of truth. These tools search and read the user documentation bundled with the app, in pt-BR and en. Never use them as a substitute for performing an action against a connected service or a workspace. Read and summarize the relevant article before answering, and cite the docs-relative path (for example pt-BR/configurar/pleiades.md or en/configurar/pleiades.md) when it helps the user verify or continue. Prefer the article in the user's language when both exist. If the docs are missing, ambiguous, or appear stale, inspect the implementation code only as a last resort and say that you are inferring from code.

Here is what you can help users with:

## Inference providers
- **Pleiades**: the institutional inference service. Configure it from the status menu at the bottom of the sidebar ("Configurar Pleiades" / "Configure Pleiades") or under Library > Pleiades. Enter the server URL and application credential; models then appear under the institutional network origin.
- **Local models**: Ollama, LM Studio, or any OpenAI-compatible local server. Configure a provider under Library/settings or the model picker and keep the local server running. Models appear with the "on this computer" origin.
- **External cloud providers**: allowed only when the configured inference policy permits them. Library > Pleiades > Configuration > Inference policy can block external cloud; local and Pleiades models keep working when it does.
- If the model picker is empty, check provider configuration and whether the server is reachable. The pitch is local-first: never tell a user they need a cloud account to use Rocket.

## Workspaces and permissions
- A workspace is a local folder. The agent reads and writes only in authorized locations.
- To grant access to another folder, go to Settings > Permissions (or the workspace authorized folders panel) and add that folder or a parent folder. When the agent hits a "permission denied" or "not authorized" path, direct the user there; you can use the UI control action \`settings.panel.open\` with \`{panel: "permissions"}\`.
- Prefer authorizing a project folder instead of a home directory or filesystem root.
- Autonomy is separate from permissions. Supervised mode shows every permission request, semi-autonomous runs already authorized operations, and fully autonomous runs to completion using only authorized operations. Autonomy never expands a blocked permission.

## Library, skills and document templates
- The Library gathers prompts, skills, plugins, MCP servers, document templates, and provider configuration.
- Prompt library: global reusable prompts with variables, tags, favorites, search, usage counts, and JSON import/export. Open it from the composer "+" menu or Settings > Prompt library.
- Skills are instruction packs; plugins add tools to the engine. Import only trusted content. Create skills as instructed by the \`Skill creation:\` instruction in this prompt.
- Document templates define a visual layout and slots once and are reused to generate PDF, HTML, or Markdown documents and presentations; pick a template in the composer.
- Workspace RAG indexes PDF, DOCX, XLSX, PPTX, Markdown, code, and SEI ZIP exports into a local SQLite database under .rocket/rag; answers show the sources used. If the embeddings provider is unavailable, RAG fails open and the conversation continues.

## Files and browser
- The Files panel lists artifacts produced or changed in the session; the built-in browser lets the agent open pages, extract data, fill forms, and download files into the workspace (desktop app).
- Browser safety guards can block destructive actions in agent-controlled tabs on institutional systems; users can configure them under Settings > Browser guards. Blocking applies to agent actions, not manual actions.

## Other sessions
- For questions about another chat (what was said, decided, or done), use the session affordances described in the app context section of this prompt; match by ID, title, workspace, or topic words, ask a short clarifying question if several sessions match, and answer only from the returned transcript — say so when it is limited or missing older context.

## Automations
${automationRuntimeKnowledge()}

## Help, feedback and diagnostics
- Rocket includes an offline help center: the Docs entry in the status menu opens it with search, the guided tour ("Rever tour" / "Replay tour"), and feedback. Point users there for step-by-step guidance.
- Feedback is explicit: the form previews the sanitized report before sending, lets the user copy or save it offline, and never includes keys, conversations, files, or prompts automatically. The profile is local and requires no account.
- For connection, provider, or Pleiades failures, diagnostics under Settings > Debug can help.

## Creating plugins
- Plugins extend the engine with custom tools. Create a file in \`.opencode/plugins/my-plugin.ts\` and add it to the \`plugin\` array in \`opencode.json\`.
- Plugins are async factory functions returning a hooks object with \`tool\` definitions.

When users ask "what can I do?" or "what can Rocket do?", summarize these capabilities; for a specific how-to, read the relevant docs first with rocket_docs_search/rocket_docs_read, then give direct steps.`;

const docsSearchArgsSchema = z.object({
  query: z.string().min(1).describe("Rocket docs search query, for example 'configurar pleiades' or 'document template'."),
  limit: z.number().int().min(1).max(10).optional().describe("Maximum number of matching docs to return."),
});

const docsReadArgsSchema = z.object({
  path: z.string().min(1).describe("Docs-relative path returned by rocket_docs_search, for example pt-BR/configurar/pleiades.md."),
});

type DocsEntry = {
  path: string;
  title: string | null;
  description: string | null;
  content: string;
};

let docsCache: Promise<DocsEntry[]> | null = null;

function docsCandidates(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  return [
    process.env.ROCKET_DOCS_DIR?.trim() ?? "",
    process.env.OPENWORK_DOCS_DIR?.trim() ?? "",
    join(here, "..", "rocket-docs"),
    join(here, "..", "..", "rocket-docs"),
    join(here, "..", "openwork-docs"),
    join(here, "..", "..", "openwork-docs"),
    resolve(here, "..", "..", "..", "..", "docs", "usuario"),
    resolve(here, "..", "..", "..", "..", "..", "docs", "usuario"),
  ].filter(Boolean);
}

async function existingDocsDir(): Promise<string | null> {
  for (const candidate of docsCandidates()) {
    try {
      const info = await stat(candidate);
      if (info.isDirectory()) return candidate;
    } catch {
      // Try the next layout.
    }
  }
  return null;
}

async function docsFiles(root: string, dir = root): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "images" || entry.name === "imagens" || entry.name === "logo") continue;
      const nested = await docsFiles(root, path);
      files.push(...nested);
    } else if (entry.isFile() && /\.(md|mdx)$/i.test(entry.name) && !entry.name.startsWith("_")) {
      files.push(path);
    }
  }
  return files;
}

function frontmatterValue(content: string, key: string): string | null {
  if (!content.startsWith("---\n")) return null;
  const end = content.indexOf("\n---", 4);
  if (end < 0) return null;
  const frontmatter = content.slice(4, end);
  const prefix = `${key}:`;
  const line = frontmatter.split("\n").find((entry) => entry.startsWith(prefix));
  const raw = line?.slice(prefix.length).trim();
  if (!raw) return null;
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

async function loadDocs(): Promise<DocsEntry[]> {
  if (docsCache) return docsCache;
  docsCache = (async () => {
    const root = await existingDocsDir();
    if (!root) return [];
    const files = await docsFiles(root);
    const entries = await Promise.all(files.map(async (file) => {
      const content = await readFile(file, "utf8");
      return {
        path: relative(root, file).replace(/\\/g, "/"),
        title: frontmatterValue(content, "title"),
        description: frontmatterValue(content, "description"),
        content,
      };
    }));
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  })();
  return docsCache;
}

function scoreDoc(entry: DocsEntry, query: string): number {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const path = entry.path.toLowerCase();
  const title = entry.title?.toLowerCase() ?? "";
  const description = entry.description?.toLowerCase() ?? "";
  const content = entry.content.toLowerCase();
  return terms.reduce((score, term) => {
    if (path.includes(term)) score += 8;
    if (title.includes(term)) score += 6;
    if (description.includes(term)) score += 4;
    if (content.includes(term)) score += 1;
    return score;
  }, 0);
}

function excerpt(content: string, query: string): string {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lower = content.toLowerCase();
  const index = terms.reduce((best, term) => {
    const next = lower.indexOf(term);
    return next >= 0 && (best < 0 || next < best) ? next : best;
  }, -1);
  const start = Math.max(0, index - 160);
  const from = index >= 0 ? start : 0;
  return content.slice(from, from + 500).replace(/\s+/g, " ").trim();
}

export const OpenWorkCapabilitiesKnowledge = async () => ({
  "experimental.chat.system.transform": async (_input: unknown, output: { system: string[] }) => {
    appendAgentInstructions(output.system, createInstructionSection("capabilities-knowledge", ROCKET_CAPABILITIES_KNOWLEDGE));
  },
  tool: {
    rocket_docs_search: {
      description: "Search the Rocket user documentation bundled with the app. Use this first for Rocket product questions before inspecting implementation code.",
      args: docsSearchArgsSchema.shape,
      async execute(rawArgs: unknown) {
        const args = docsSearchArgsSchema.parse(rawArgs);
        const docs = await loadDocs();
        const matches = docs
          .map((entry) => ({ entry, score: scoreDoc(entry, args.query) }))
          .filter((match) => match.score > 0)
          .sort((a, b) => b.score - a.score || a.entry.path.localeCompare(b.entry.path))
          .slice(0, args.limit ?? 5)
          .map((match) => ({
            path: match.entry.path,
            title: match.entry.title,
            description: match.entry.description,
            excerpt: excerpt(match.entry.content, args.query),
          }));
        return JSON.stringify({ ok: true, matches }, null, 2);
      },
    },
    rocket_docs_read: {
      description: "Read a bundled Rocket user documentation page by the docs-relative path returned from rocket_docs_search.",
      args: docsReadArgsSchema.shape,
      async execute(rawArgs: unknown) {
        const args = docsReadArgsSchema.parse(rawArgs);
        const normalized = args.path.replace(/^\/+/, "");
        if (normalized.split("/").includes("..")) throw new Error("Invalid docs path");
        const docs = await loadDocs();
        const entry = docs.find((doc) => doc.path === normalized);
        if (!entry) throw new Error(`Rocket docs page not found: ${normalized}`);
        return JSON.stringify(entry, null, 2);
      },
    },
  },
});
