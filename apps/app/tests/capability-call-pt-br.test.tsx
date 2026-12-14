import { describe, expect, test } from "bun:test";
import type { DynamicToolUIPart } from "ai";
import { renderToStaticMarkup } from "react-dom/server";

import { CapabilityCallLine } from "@/components/chat/capability-call-line";
import { getCapabilityCallSentence } from "@/lib/capability-call";
import { setLocale } from "@/i18n";

setLocale("pt-BR");

function toolPart(toolName: string, state: "output-available" | "output-error" = "output-available"): DynamicToolUIPart {
  return {
    type: "dynamic-tool",
    toolName,
    toolCallId: "call_test",
    state,
    input: {},
    ...(state === "output-available"
      ? { output: {} }
      : { errorText: "boom" }),
  } as DynamicToolUIPart;
}

describe("capability sentences in pt-BR", () => {
  test("translates built-in browser tool labels", () => {
    expect(getCapabilityCallSentence(toolPart("browser_act"))).toMatchObject({
      past: "Executou ações · Navegador",
      present: "Executando ações · Navegador",
    });
    expect(getCapabilityCallSentence(toolPart("browser_navigate")).past).toBe("Navegou · Navegador");
    expect(getCapabilityCallSentence(toolPart("browser_observe")).past).toBe("Observou · Navegador");
    expect(getCapabilityCallSentence(toolPart("browser_extract")).past).toBe("Extraiu · Navegador");
    expect(getCapabilityCallSentence(toolPart("browser_tabs")).past).toBe("Listou abas · Navegador");
    expect(getCapabilityCallSentence(toolPart("browser_open")).past).toBe("Abriu · Navegador");
  });

  test("falls back to a translated generic verb for unknown tools", () => {
    expect(getCapabilityCallSentence(toolPart("custom_unknown_action")).past).toBe("Usou unknown action · Custom");
  });

  test("renders failure and technical details in pt-BR", () => {
    const html = renderToStaticMarkup(<CapabilityCallLine part={toolPart("browser_act", "output-error")} />);

    expect(html).toContain("falhou");
    expect(html).toContain("Mostrar o que fazer a seguir");
  });
});
