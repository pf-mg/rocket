/** @jsxImportSource react */
import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { currentLocale, setLocale } from "../src/i18n";
import {
  AppErrorBoundary,
  buildCrashReport,
  describeCrash,
} from "../src/react-app/shell/app-error-boundary";

const initialLocale = currentLocale();
afterEach(() => setLocale(initialLocale));

// react-dom/server rethrows instead of running error boundaries, so the state
// transition is driven directly and render() produces what the person sees.
function renderFallback(thrown: unknown): string {
  const boundary = new AppErrorBoundary({ children: null });
  boundary.state = AppErrorBoundary.getDerivedStateFromError(thrown);
  return renderToStaticMarkup(<>{boundary.render()}</>);
}

describe("app error boundary", () => {
  test("shows the recovery screen in the person's language, details closed", () => {
    setLocale("pt-BR");
    const portuguese = renderFallback(new Error("render exploded"));
    expect(portuguese).toContain("O Rocket encontrou um erro inesperado");
    expect(portuguese).toContain("Recarregar");
    expect(portuguese).not.toContain("render exploded");

    setLocale("en");
    expect(renderFallback(new Error("render exploded"))).toContain("Rocket hit an unexpected error");
  });

  test("renders children untouched when nothing throws", () => {
    expect(renderToStaticMarkup(<AppErrorBoundary><p>session</p></AppErrorBoundary>)).toBe("<p>session</p>");
  });

  test("describes anything that can be thrown", () => {
    expect(describeCrash("context is missing")).toEqual({ message: "context is missing", stack: "" });
    expect(describeCrash(Object.create(null))).toEqual({ message: "Unknown error", stack: "" });
  });

  test("keeps credentials out of the report", () => {
    const error = new Error("GET https://ana:hunter22@host/x?token=abc123 Bearer abc.def sk-proj-1234567890");
    error.stack = `Error: ${error.message}\n    at useLocal (providers.tsx:42)`;
    const report = buildCrashReport(describeCrash(error), { version: "1.0.2", deployment: "desktop" });

    for (const secret of ["hunter22", "abc123", "abc.def", "sk-proj-1234567890"]) {
      expect(report).not.toContain(secret);
    }
    expect(report).toStartWith("Rocket 1.0.2 (desktop)\n\n");
    expect(report).toContain("providers.tsx:42");
  });
});
