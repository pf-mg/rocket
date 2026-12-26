/** @jsxImportSource react */
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DynamicToolUIPart, UIMessage } from "ai";

import { BrowserScopeLine } from "../src/components/chat/browser-scope-line";
import { setLocale } from "../src/i18n";
import { browserActivity } from "../src/lib/browser-scope";

beforeEach(() => setLocale("pt-BR"));
afterAll(() => setLocale("pt-BR"));

function assistant(...parts: DynamicToolUIPart[]): UIMessage {
  return { id: "assistant-1", role: "assistant", parts };
}

const browsed: DynamicToolUIPart = {
  type: "dynamic-tool", toolName: "browser_open", toolCallId: "open", state: "output-available", input: {}, output: "{}",
};
const refused: DynamicToolUIPart = {
  type: "dynamic-tool", toolName: "bash", toolCallId: "refused", state: "output-error",
  input: { command: "open https://example.test" }, errorText: "Error: [builtin_browser_only] This conversation...",
};
const command: DynamicToolUIPart = {
  type: "dynamic-tool", toolName: "bash", toolCallId: "ls", state: "output-error", input: { command: "ls" }, errorText: "failed",
};

describe("browser activity in a turn", () => {
  test("counts Rocket's browser and refused external browsers only", () => {
    expect(browserActivity([assistant(command)])).toEqual({ used: false, blocked: false });
    expect(browserActivity([assistant(browsed)])).toEqual({ used: true, blocked: false });
    expect(browserActivity([assistant(browsed, refused, command)])).toEqual({ used: true, blocked: true });
  });

  test("a refusal stops being news once the agent is back in Rocket's browser", () => {
    expect(browserActivity([assistant(refused), assistant(browsed)])).toEqual({ used: true, blocked: false });
  });
});

describe("browser scope line", () => {
  const render = (scope: "builtin" | "external", blocked = false) => renderToStaticMarkup(
    <BrowserScopeLine scope={scope} blocked={blocked} onChange={() => Promise.resolve()} />,
  );

  test("offers the opposite choice of the one in force", () => {
    expect(render("builtin")).toContain("Navegando só no navegador do Rocket");
    expect(render("builtin")).toContain("Permitir navegador externo");
    expect(render("external")).toContain("Navegador externo permitido nesta conversa");
    expect(render("external")).toContain("Voltar a navegar só no Rocket");
  });

  test("says when an external browser was refused", () => {
    expect(render("builtin", true)).toContain("O agente tentou abrir outro navegador, e o Rocket impediu");
    expect(render("external", true)).not.toContain("impediu");
  });
});
