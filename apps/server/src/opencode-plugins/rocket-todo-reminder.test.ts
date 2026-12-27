import { describe, expect, test } from "bun:test";

import * as pluginModule from "./rocket-todo-reminder.js";

const { RocketTodoReminder } = pluginModule;

type ToolPart = { type: "tool"; tool: string; state: { status: string; input: unknown; output?: string } };

const tool = (name: string, output = "ok", input: unknown = {}): ToolPart => ({
  type: "tool",
  tool: name,
  state: { status: "completed", input, output },
});
const todowrite = (...statuses: string[]) =>
  tool("todowrite", "[]", { todos: statuses.map((status) => ({ content: "Etapa", status, priority: "high" })) });
const many = (count: number) => Array.from({ length: count }, () => tool("bash"));

/** Índices das partes que chegam ao modelo com o lembrete. */
async function reminded(parts: ToolPart[]): Promise<number[]> {
  const plugin = await RocketTodoReminder();
  const messages = parts.map((part) => ({ info: { role: "assistant" }, parts: [part] }));
  await plugin["experimental.chat.messages.transform"]({}, { messages });
  return messages.flatMap((message, index) =>
    message.parts[0]?.state.output?.includes("<system-reminder>") ? [index] : [],
  );
}

describe("RocketTodoReminder", () => {
  test("exports only the plugin factory", () => {
    expect(Object.keys(pluginModule)).toEqual(["RocketTodoReminder"]);
  });

  test("reminds after every five tool calls without an update", async () => {
    expect(await reminded([todowrite("in_progress", "pending"), ...many(4)])).toEqual([]);
    expect(await reminded([todowrite("in_progress", "pending"), ...many(11)])).toEqual([5, 10]);
  });

  test("an update restarts the count and keeps earlier reminders in place", async () => {
    const history = [todowrite("in_progress"), ...many(5), todowrite("in_progress"), ...many(4)];
    expect(await reminded(history)).toEqual([5]);
    expect(await reminded([...history, tool("bash")])).toEqual([5, 11]);
  });

  test("stays silent without a list or with every item finished", async () => {
    expect(await reminded(many(12))).toEqual([]);
    expect(await reminded([todowrite("completed", "cancelled"), ...many(12)])).toEqual([]);
  });

  test("does not change the original part", async () => {
    const parts = [todowrite("pending"), ...many(5)];
    await reminded(parts);
    expect(parts[5]?.state.output).toBe("ok");
  });

  test("tolerates incomplete parts", async () => {
    const plugin = await RocketTodoReminder();
    const messages: unknown[] = [null, {}, { parts: [null, { type: "tool", tool: "todowrite" }, { type: "tool", tool: "todowrite", state: { status: "completed" } }] }];
    await plugin["experimental.chat.messages.transform"]({}, { messages });
    expect(messages).toHaveLength(3);
  });
});
