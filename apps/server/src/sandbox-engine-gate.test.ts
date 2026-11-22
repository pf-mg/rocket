import { expect, test } from "bun:test";
import { assertSandboxEngineRequest } from "./sandbox-engine-gate.js";

test("the composed engine gate allows only bounded session APIs and rejects host execution", () => {
  for (const [path, method] of [["/api/model", "GET"], ["/api/session", "POST"], ["/api/session/ses_1/prompt", "POST"], ["/api/session/ses_1/message", "GET"]]) {
    expect(() => assertSandboxEngineRequest(path!, method!, { text: "hello" })).not.toThrow();
  }
  for (const [path, method] of [["/api/pty", "GET"], ["/api/session/ses_1/shell", "POST"], ["/api/file", "GET"], ["/api/mcp", "POST"], ["/api/plugin", "GET"], ["/api/session/ses_1", "DELETE"], ["/api/%2e%2e/file", "GET"], ["/api/session?location=x", "GET"]]) {
    expect(() => assertSandboxEngineRequest(path!, method!, {})).toThrow();
  }
  expect(() => assertSandboxEngineRequest("/api/session/ses_1/prompt", "POST", { parts: [{ type: "file", url: "file:///secret" }] })).toThrow();
});
