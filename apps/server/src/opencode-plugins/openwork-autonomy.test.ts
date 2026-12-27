import { afterEach, describe, expect, test } from "bun:test";
import { readFile, rm } from "node:fs/promises";
import { mkdtempOutsideOsTemp } from "../test-workspace-root.js";
import { join } from "node:path";

import {
  autoQuestionAnswers,
  defaultAutonomyPolicy,
  writeAutonomySessionPolicy,
} from "../autonomy-policy.js";
import { OpenWorkAutonomy } from "./openwork-autonomy.js";

const roots: string[] = [];

async function workspace() {
  const root = await mkdtempOutsideOsTemp("rocket-autonomy-plugin-");
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

describe("autonomy plugin", () => {
  test("exports only the plugin factory", async () => {
    const module = await import("./openwork-autonomy.js");
    expect(Object.keys(module)).toEqual(["OpenWorkAutonomy"]);
  });

  test("allows an authorized permission ask", async () => {
    const root = await workspace();
    const policy = defaultAutonomyPolicy("fully", root, {
      executionId: "exe_plugin",
      taskId: "task-1",
      operations: ["read", "write"],
      allowedDirectories: [join(root, "reports")],
      artifactTypes: ["pdf"],
    });
    await writeAutonomySessionPolicy(root, "ses_1", policy);
    const hooks = await OpenWorkAutonomy({ directory: root });
    const output: { status: "ask" | "deny" | "allow" } = { status: "ask" };
    await hooks["permission.ask"]({
      type: "edit",
      sessionID: "ses_1",
      metadata: { filepath: join(root, "reports", "2026-01.pdf") },
    }, output);
    expect(output.status).toBe("allow");
  });

  test("denies an unauthorized ask in fully autonomous mode", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_1", defaultAutonomyPolicy("fully", root, {
      allowedDirectories: [join(root, "reports")],
      artifactTypes: ["pdf"],
    }));
    const hooks = await OpenWorkAutonomy({ directory: root });
    const output: { status: "ask" | "deny" | "allow" } = { status: "ask" };
    await hooks["permission.ask"]({
      type: "edit",
      sessionID: "ses_1",
      metadata: { filepath: join(root, "outside.pdf") },
    }, output);
    expect(output.status).toBe("deny");
  });

  test("finds a global policy when the engine directory differs from the workspace", async () => {
    const root = await workspace();
    const other = await workspace();
    const globalDir = await workspace();
    const previous = process.env.OPENWORK_AUTONOMY_GLOBAL_DIR;
    process.env.OPENWORK_AUTONOMY_GLOBAL_DIR = globalDir;
    try {
      await writeAutonomySessionPolicy(root, "ses_global", defaultAutonomyPolicy("fully", root, {
        operations: ["read", "write"],
        allowedDirectories: [root],
        artifactTypes: ["pdf"],
      }), { global: true });
      const hooks = await OpenWorkAutonomy({ directory: other });
      const output: { status: "ask" | "deny" | "allow" } = { status: "ask" };
      await hooks["permission.ask"]({
        type: "edit",
        sessionID: "ses_global",
        metadata: { filepath: join(root, "relatorio.pdf") },
      }, output);
      expect(output.status).toBe("allow");
    } finally {
      if (previous === undefined) delete process.env.OPENWORK_AUTONOMY_GLOBAL_DIR;
      else process.env.OPENWORK_AUTONOMY_GLOBAL_DIR = previous;
    }
  });

  test("leaves an engine deny untouched", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_1", defaultAutonomyPolicy("fully", root, {
      operations: ["write"],
      allowedDirectories: [root],
    }));
    const hooks = await OpenWorkAutonomy({ directory: root });
    const output: { status: "ask" | "deny" | "allow" } = { status: "deny" };
    await hooks["permission.ask"]({
      type: "edit",
      sessionID: "ses_1",
      metadata: { filepath: join(root, "report.pdf") },
    }, output);
    expect(output.status).toBe("deny");
  });

  test("ignores sessions without a policy", async () => {
    const root = await workspace();
    const hooks = await OpenWorkAutonomy({ directory: root });
    const output: { status: "ask" | "deny" | "allow" } = { status: "ask" };
    await hooks["permission.ask"]({ type: "webfetch", sessionID: "ses_other" }, output);
    expect(output.status).toBe("ask");
  });

  test("stops tools that would write outside the writable paths without asking", async () => {
    const root = await workspace();
    const input = join(root, "entrada");
    const output = join(input, "Resultados", "a.xlsx");
    await writeAutonomySessionPolicy(root, "ses_1", defaultAutonomyPolicy("fully", root, {
      executionId: "exe_block",
      writablePaths: [output],
      protectedPaths: [input],
    }));
    const hooks = await OpenWorkAutonomy({ directory: root });
    const run = (tool: string, args: unknown) => hooks["tool.execute.before"]({ tool, sessionID: "ses_1" }, { args });
    await expect(run("openwork_spreadsheet_write", { path: "entrada/a.xlsx" })).rejects.toThrow("read-only");
    await expect(run("files_move_file", { source: join(input, "a.xlsx"), destination: join(output, "a.xlsx") })).rejects.toThrow("read-only");
    await expect(run("openwork_execute", { params: { targetPath: join(input, "a.xlsx") } })).rejects.toThrow("read-only");
    await run("openwork_spreadsheet_write", { path: join(output, "novo.xlsx") });
    await run("convert_and_save", { inputPath: join(input, "a.xlsx"), outputPath: join(output, "a.csv") });
    await run("openwork_spreadsheet_read", { path: "entrada/a.xlsx" });
    await run("read", { filePath: join(input, "a.xlsx") });
    const raw = await readFile(join(root, ".rocket", "autonomous-executions", "exe_block", "journal.jsonl"), "utf8");
    expect(raw.match(/"decision":"deny"/g)).toHaveLength(3);
  });

  test("refuses calls of a batch before the engine asks for permission", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_1", defaultAutonomyPolicy("fully", root, {
      executionId: "exe_batch",
      operations: ["read", "write", "shell", "question"],
      allowQuestions: true,
      allowedCommands: ["ls *"],
      writablePaths: [join(root, "out")],
    }));
    const hooks = await OpenWorkAutonomy({ directory: root });
    const call = (tool: string, args: unknown) => hooks["tool.execute.before"]({ tool, sessionID: "ses_1" }, { args }).then(() => "ok", (error: Error) => error.message);
    expect(await call("bash", { command: "ls -la x" })).toBe("ok");
    expect(await call("bash", { command: "ls x && rm y" })).toContain("not in any permission pack");
    expect(await call("write", { filePath: join(root, "out", "a.json"), content: "{}" })).toBe("ok");
    expect(await call("write", { filePath: join(root, "a.json"), content: "{}" })).toContain("read-only");
    expect(await call("browser_open", { url: "https://example.com" })).toContain('"browser" is not authorized');
    expect(await call("webfetch", { url: "https://example.com" })).toContain('"web" is not authorized');
    expect(await call("question", { questions: [{ options: [{ label: "Sim" }] }] })).toBe("ok");
    expect(await call("question", { questions: [{ options: [{ label: "Sim" }] }, { question: "Qual?" }] })).toContain("final answer");
    // Outside a batch the engine and the person decide as before.
    await writeAutonomySessionPolicy(root, "ses_2", defaultAutonomyPolicy("fully", root, { executionId: "exe_other", operations: ["read"] }));
    await hooks["tool.execute.before"]({ tool: "bash", sessionID: "ses_2" }, { args: { command: "rm x" } });
  });

  test("answers with the whole command, not with the pieces the engine asks about", async () => {
    const root = await workspace();
    const replies: Array<{ reply: string; message?: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      replies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    try {
    await writeAutonomySessionPolicy(root, "ses_1", defaultAutonomyPolicy("fully", root, { operations: ["read", "write"], packs: ["consult"] }));
    const hooks = await OpenWorkAutonomy({ directory: root, serverUrl: "http://engine.test" });
    const ask = async (callID: string, command: string, patterns: string[], workdir?: string) => {
      await hooks["tool.execute.before"]({ tool: "bash", sessionID: "ses_1", callID }, { args: { command, workdir } });
      await hooks.event({ event: { type: "permission.asked", properties: { id: `per_${callID}`, sessionID: "ses_1", permission: "bash", patterns, metadata: {}, tool: { messageID: "m", callID } } } });
      return replies.at(-1)?.reply;
    };
    expect(await ask("1", "ls && pwd", ["ls", "pwd"])).toBe("once");
    expect(await ask("2", "ls > ../x", ["ls"])).toBe("reject");
    expect(await ask("3", "ls", ["ls"], "/etc")).toBe("reject");
    await hooks.event({ event: { type: "permission.asked", properties: { id: "per_4", sessionID: "ses_1", permission: "bash", patterns: ["ls"], metadata: {} } } });
    expect(replies.at(-1)?.reply).toBe("reject");
    // The conversation on screen reads from here what would allow it.
    expect(await ask("5", "mkdir x", ["mkdir x"])).toBe("reject");
    expect(replies.at(-1)?.message).toContain("[permission packs=organize action=create_folder fault=pack]");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("journals tool starts without arguments", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_1", defaultAutonomyPolicy("fully", root, {
      executionId: "exe_tool",
      taskId: "task-9",
    }));
    const hooks = await OpenWorkAutonomy({ directory: root });
    await hooks["tool.execute.before"]({ tool: "write", sessionID: "ses_1" });
    const raw = await readFile(join(root, ".rocket", "autonomous-executions", "exe_tool", "journal.jsonl"), "utf8");
    expect(raw).toContain("\"tool\":\"write\"");
    expect(raw).toContain("\"taskId\":\"task-9\"");
  });

  test("journals only the skill name for a skill load", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_1", defaultAutonomyPolicy("fully", root, {
      executionId: "exe_skill",
      taskId: "task-10",
    }));
    const hooks = await OpenWorkAutonomy({ directory: root });
    await hooks["tool.execute.before"](
      { tool: "skill", sessionID: "ses_1" },
      { args: { name: "portal-institucional", prompt: "conteúdo sensível" } },
    );
    const raw = await readFile(join(root, ".rocket", "autonomous-executions", "exe_skill", "journal.jsonl"), "utf8");
    expect(raw).toContain("\"skill\":\"portal-institucional\"");
    expect(raw).not.toContain("conteúdo sensível");
  });
});


describe("autonomy system prompt", () => {
  test("includes authorized shell patterns and directories for the session", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_prompt", defaultAutonomyPolicy("fully", root, {
      operations: ["read", "write", "shell", "question"],
      allowedDirectories: [root],
      allowedCommands: ["ls *", "cat *"],
      allowQuestions: true,
    }));
    const hooks = await OpenWorkAutonomy({ directory: root });
    const output = { system: ["base prompt"] };
    await hooks["experimental.chat.system.transform"]({ sessionID: "ses_prompt" }, output);
    expect(output.system).toHaveLength(1);
    expect(output.system[0]).toContain("Autonomy policy for this session");
    expect(output.system[0]).toContain("Shell commands are pre-authorized");
    expect(output.system[0]).toContain("- ls *");
    expect(output.system[0]).toContain("- cat *");
    expect(output.system[0]).toContain(`Pre-authorized directories: ${root}`);
    expect(output.system[0]).toContain("first/recommended option");
  });

  test("states that shell is not pre-authorized when it is not enabled", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_prompt_no_shell", defaultAutonomyPolicy("semi", root, {
      operations: ["read", "write"],
    }));
    const hooks = await OpenWorkAutonomy({ directory: root });
    const output = { system: ["base prompt"] };
    await hooks["experimental.chat.system.transform"]({ sessionID: "ses_prompt_no_shell" }, output);
    expect(output.system[0]).toContain("Shell commands are not pre-authorized");
  });

  test("leaves the system prompt untouched without an autonomy policy", async () => {
    const root = await workspace();
    const hooks = await OpenWorkAutonomy({ directory: root });
    const output = { system: ["base prompt"] };
    await hooks["experimental.chat.system.transform"]({ sessionID: "ses_unknown" }, output);
    expect(output.system).toEqual(["base prompt"]);
  });
});

describe("autonomy question auto-answer", () => {
  test("uses the first option of each question", () => {
    expect(autoQuestionAnswers([
      { options: [{ label: "Recomendado" }, { label: "Alternativa" }] },
      { options: [{ label: "Sim" }] },
    ])).toEqual([["Recomendado"], ["Sim"]]);
    expect(autoQuestionAnswers([{ options: [] }])).toEqual([]);
  });

  test("replies to a v2 question when the policy allows questions", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_q", defaultAutonomyPolicy("fully", root, {
      executionId: "exe_q",
      taskId: "task-q",
      allowQuestions: true,
    }));
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; body: unknown }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    try {
      const hooks = await OpenWorkAutonomy({ directory: root, serverUrl: "http://engine.test" });
      await hooks.event({
        event: {
          type: "question.v2.asked",
          properties: {
            id: "que_1",
            sessionID: "ses_q",
            questions: [{ options: [{ label: "Recomendado" }, { label: "Outro" }] }],
          },
        },
      });
      expect(calls).toHaveLength(1);
      const replyUrl = new URL(calls[0]!.url);
      expect(replyUrl.pathname).toBe("/api/session/ses_q/question/que_1/reply");
      expect(replyUrl.searchParams.get("directory")).toBe(root);
      expect(calls[0]?.body).toEqual({ answers: [["Recomendado"]] });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("auto-rejects an unauthorized v2 permission in fully autonomous mode", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_p", defaultAutonomyPolicy("fully", root, {
      executionId: "exe_p",
      taskId: "task-p",
      operations: ["read", "write"],
      allowedDirectories: [join(root, "reports")],
      artifactTypes: ["pdf"],
    }));
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; body: unknown }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    try {
      const hooks = await OpenWorkAutonomy({ directory: root, serverUrl: "http://engine.test" });
      await hooks.event({
        event: {
          type: "permission.v2.asked",
          properties: {
            id: "per_1",
            sessionID: "ses_p",
            action: "external_directory",
            resources: [join(root, "outside/*")],
            metadata: {
              command: "cat outside/file.txt",
              directories: [join(root, "outside")],
              patterns: [join(root, "outside/*")],
            },
          },
        },
      });
      expect(calls).toHaveLength(1);
      const replyUrl = new URL(calls[0]!.url);
      expect(replyUrl.pathname).toBe("/api/session/ses_p/permission/per_1/reply");
      // With feedback the model goes on without the operation.
      expect(calls[0]?.body).toEqual({ reply: "reject", message: expect.stringContaining("Blocked by the autonomy policy") });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("auto-rejects a legacy permission event in fully autonomous mode", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_legacy", defaultAutonomyPolicy("fully", root, {
      operations: ["read", "write"],
      allowedDirectories: [join(root, "reports")],
      artifactTypes: ["pdf"],
    }));
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; body: unknown }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    try {
      const hooks = await OpenWorkAutonomy({ directory: root, serverUrl: "http://engine.test" });
      await hooks.event({
        event: {
          type: "permission.asked",
          properties: {
            id: "per_legacy",
            sessionID: "ses_legacy",
            permission: "external_directory",
            patterns: [join(root, "outside/*")],
            metadata: {
              directories: [join(root, "outside")],
              patterns: [join(root, "outside/*")],
            },
          },
        },
      });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toContain("/api/session/ses_legacy/permission/per_legacy/reply");
      expect(calls[0]?.body).toMatchObject({ reply: "reject", message: expect.stringContaining("outside allowed directories") });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("auto-allows a v2 permission inside internal Rocket folders", async () => {
    const root = await workspace();
    const templates = join(root, "xdg", "openwork", "templates");
    await writeAutonomySessionPolicy(root, "ses_p2", defaultAutonomyPolicy("fully", root, {
      operations: ["read", "write"],
      allowedDirectories: [templates],
      artifactTypes: ["pdf"],
    }));
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; body: unknown }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    try {
      const hooks = await OpenWorkAutonomy({ directory: root, serverUrl: "http://engine.test" });
      await hooks.event({
        event: {
          type: "permission.v2.asked",
          properties: {
            id: "per_2",
            sessionID: "ses_p2",
            action: "external_directory",
            resources: [join(templates, "relatorio/*")],
            metadata: {
              directories: [join(templates, "relatorio")],
              patterns: [join(templates, "relatorio/*")],
            },
          },
        },
      });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.body).toEqual({ reply: "once" });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("does not reply when questions are not authorized", async () => {
    const root = await workspace();
    await writeAutonomySessionPolicy(root, "ses_q2", defaultAutonomyPolicy("fully", root, {
      allowQuestions: false,
    }));
    const originalFetch = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    try {
      const hooks = await OpenWorkAutonomy({ directory: root, serverUrl: "http://engine.test" });
      await hooks.event({
        event: {
          type: "question.v2.asked",
          properties: { id: "que_2", sessionID: "ses_q2", questions: [{ options: [{ label: "X" }] }] },
        },
      });
      expect(called).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
