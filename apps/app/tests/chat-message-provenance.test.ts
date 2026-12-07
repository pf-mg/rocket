import { describe, expect, test } from "bun:test";
import type { UIMessage } from "ai";

import { getMessageProvider } from "../src/components/chat/utils";

function message(metadata: unknown): UIMessage {
  return {
    id: "assistant-1",
    role: "assistant",
    metadata,
    parts: [{ type: "text", text: "Hello", state: "done" }],
  };
}

describe("message provenance metadata", () => {
  test("extracts the provider and model recorded for an assistant message", () => {
    expect(getMessageProvider(message({
      opencode: { created: 1, providerID: "openrouter", modelID: "gpt-5" },
    }))).toEqual({ providerID: "openrouter", modelID: "gpt-5" });
  });

  test("returns null for older messages without provider metadata", () => {
    expect(getMessageProvider(message({ opencode: { created: 1 } }))).toBeNull();
    expect(getMessageProvider(message(undefined))).toBeNull();
  });

  test("trims the recorded provider and tolerates a missing model", () => {
    expect(getMessageProvider(message({
      opencode: { providerID: "  ollama  " },
    }))).toEqual({ providerID: "ollama", modelID: "" });
  });
});
