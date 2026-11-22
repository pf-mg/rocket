import { expect, test } from "bun:test";
import { sandboxHostRequest, sandboxPromptHasHostFiles } from "./sandbox-host-guards.js";

test("mandatory-mode route classifier identifies host files, execution and MCP while permitting session operations", () => {
  for (const path of ["/workspace/ws/files/raw", "/workspace/ws/inbox", "/workspace/ws/artifacts/resolve", "/files/sessions/id/ops", "/cloud-computer/frame", "/workspace/ws/mcp-apps/call", "/mcp/managed/ws/local"]) expect(sandboxHostRequest("GET", path, false)).toBe(true);
  for (const path of ["/api/session/s/shell", "/api/session/s/command", "/api/pty", "/api/experimental/mcp/local", "/api/rpc/custom/run", "/api/config", "/api/session/s/%73hell"]) expect(sandboxHostRequest("POST", path, true)).toBe(true);
  for (const path of ["/api/session", "/api/session/s/prompt", "/api/session/s/model", "/api/session/s/abort"]) expect(sandboxHostRequest("POST", path, true)).toBe(false);
  const context = "/workspace/ws/opencode2/api/experimental/session/s/instructions/entries/openwork-context";
  expect(sandboxHostRequest("PUT", context, true)).toBe(false);
  expect(sandboxHostRequest("POST", context, true)).toBe(true);
  expect(sandboxHostRequest("PUT", context.replace("openwork-context", "arbitrary-entry"), true)).toBe(true);
  expect(sandboxHostRequest("PUT", `${context}/execute`, true)).toBe(true);
});

test("mandatory-mode prompt screening detects nested file attachments without blocking text", () => {
  expect(sandboxPromptHasHostFiles({ parts: [{ type: "file", url: "file:///host/secret" }] })).toBe(true);
  expect(sandboxPromptHasHostFiles({ messages: [{ nested: { url: "FILE:///host/secret" } }] })).toBe(true);
  expect(sandboxPromptHasHostFiles({ text: "read file:///host/secret with the guest read tool" })).toBe(false);
});
