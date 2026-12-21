import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fc from "fast-check";
import { parseEngineConfigError } from "./engine-config-error.mjs";

const RUNS = { numRuns: 100 };

// Texto de uma linha, sem ESC nem quebras, sem espaços nas pontas e não vazio.
const lineText = fc
  .string({ minLength: 1, maxLength: 40, unit: "binary" })
  .filter((s) => !/[\u001b\r\n]/.test(s) && s === s.trim() && s.length > 0);

const detailsArb = fc.array(lineText, { minLength: 0, maxLength: 6 });
const eolArb = fc.constantFrom("\n", "\r\n");

function render(file, details, { ansi, eol }) {
  const wrap = (text, code) => (ansi ? `\u001b[${code}m${text}\u001b[0m` : text);
  const lines = [wrap(`Configuration is invalid at ${file}`, "31"), ...details.map((d) => wrap(`↳ ${d}`, "2"))];
  return `${lines.join(eol)}${eol}`;
}

describe("Property 8: O diagnóstico extrai o arquivo e o trecho do erro", () => {
  // Feature: rocket-independence, Property 8: O diagnóstico extrai o arquivo e o trecho do erro
  // **Validates: Requirements 7.1**
  it("devolve o caminho exato e todas as linhas, com ou sem ANSI", () => {
    fc.assert(
      fc.property(lineText, detailsArb, fc.boolean(), eolArb, (file, details, ansi, eol) => {
        const parsed = parseEngineConfigError(render(file, details, { ansi, eol }));
        assert.deepEqual(parsed, { file, details });
      }),
      RUNS,
    );
  });

  // Feature: rocket-independence, Property 8: O diagnóstico extrai o arquivo e o trecho do erro
  // **Validates: Requirements 7.1**
  it("devolve null fora do formato", () => {
    const outside = fc
      .string({ maxLength: 200, unit: "binary" })
      .filter((s) => !s.includes("Configuration is invalid at"));
    fc.assert(
      fc.property(fc.oneof(outside, fc.constantFrom(undefined, null, 0, {}, [])), (output) => {
        assert.equal(parseEngineConfigError(output), null);
      }),
      RUNS,
    );
  });
});
