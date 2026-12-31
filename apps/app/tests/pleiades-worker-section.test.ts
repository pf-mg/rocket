import { describe, expect, test } from "bun:test";
import en from "../src/i18n/locales/en";
import es from "../src/i18n/locales/es";
import ptBR from "../src/i18n/locales/pt-BR";
import zh from "../src/i18n/locales/zh";
import {
  pleiadesWorkerError,
  suggestWorkerUrl,
} from "../src/react-app/domains/settings/pleiades-worker-section";

describe("Pleiades Worker section helpers", () => {
  test("maps IPC errors to message keys and keeps the hash details", () => {
    const mismatch = pleiadesWorkerError(
      new Error("Error invoking remote method: pleiades_worker_hash_mismatch expected=aa11 actual=bb22"),
    );
    expect(mismatch.key).toBe("pleiades_worker.error_hash_mismatch");
    expect(mismatch.vars).toEqual({ expected: "aa11", actual: "bb22" });
    expect(pleiadesWorkerError(new Error("pleiades_worker_install_failed exit=3")).vars).toEqual({ exit: "3" });
    expect(pleiadesWorkerError(new Error("boom")).key).toBe("pleiades_worker.error_generic");
  });

  test("suggests the worker port of the server host, https only", () => {
    expect(suggestWorkerUrl("https://pleiades.example.test/app")).toBe("https://pleiades.example.test:4001");
    expect(suggestWorkerUrl("http://pleiades.example.test")).toBe("");
    expect(suggestWorkerUrl("not a url")).toBe("");
  });

  test("every UI text exists in en, es, pt-BR and zh with the same placeholders", () => {
    const keys = Object.keys(en).filter((key) => key.startsWith("pleiades_worker."));
    expect(keys.length).toBeGreaterThan(30);
    const placeholders = (value: string) => [...(value.match(/\{[a-z]+\}/g) ?? [])].sort();
    for (const locale of [es, ptBR, zh] as Array<Record<string, string>>) {
      for (const key of keys) {
        expect(locale[key]).toBeTruthy();
        expect(placeholders(locale[key])).toEqual(placeholders((en as Record<string, string>)[key]));
      }
    }
  });
});
