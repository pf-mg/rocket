import { afterEach, describe, expect, test } from "bun:test";

import { defaultPleiadesFetch } from "../src/app/lib/pleiades";

const globals = globalThis as unknown as { window?: unknown };
const originalWindow = globals.window;

afterEach(() => {
  if (originalWindow === undefined) delete globals.window;
  else globals.window = originalWindow;
});

describe("defaultPleiadesFetch", () => {
  test("fora do desktop usa o fetch global", async () => {
    delete globals.window;
    const original = globalThis.fetch;
    let called = "";
    globalThis.fetch = ((input: string) => {
      called = String(input);
      return Promise.resolve(new Response("{}"));
    }) as typeof fetch;
    try {
      await defaultPleiadesFetch("https://pleiades.example/models", 1000)("https://pleiades.example/models", {});
    } finally {
      globalThis.fetch = original;
    }
    expect(called).toBe("https://pleiades.example/models");
  });

  test("no desktop, host remoto passa pelo processo principal", async () => {
    globals.window = { __OPENWORK_ELECTRON__: {} };
    const original = globalThis.fetch;
    let globalFetchCalled = false;
    globalThis.fetch = (() => {
      globalFetchCalled = true;
      return Promise.resolve(new Response("{}"));
    }) as unknown as typeof fetch;
    try {
      // Sem a ponte Electron o transporte do main rejeita; o fetch global não pode ser usado.
      await expect(
        defaultPleiadesFetch("https://pleiades.example/models", 1000)("https://pleiades.example/models", {}),
      ).rejects.toBeDefined();
    } finally {
      globalThis.fetch = original;
    }
    expect(globalFetchCalled).toBe(false);
  });

  test("no desktop, loopback usa o fetch do renderer", async () => {
    globals.window = { __OPENWORK_ELECTRON__: {} };
    const original = globalThis.fetch;
    let called = false;
    globalThis.fetch = (() => {
      called = true;
      return Promise.resolve(new Response("{}"));
    }) as unknown as typeof fetch;
    try {
      await defaultPleiadesFetch("http://127.0.0.1:4000/models", 1000)("http://127.0.0.1:4000/models", {});
    } finally {
      globalThis.fetch = original;
    }
    expect(called).toBe(true);
  });
});
