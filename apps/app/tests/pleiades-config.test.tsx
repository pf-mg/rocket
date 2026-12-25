/** @jsxImportSource react */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";

import { setLocale } from "../src/i18n";

GlobalRegistrator.register({ url: "http://localhost/" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// react-dom decide o suporte ao evento `input` ao ser carregado; precisa vir depois do registro do DOM.
const { createRoot } = await import("react-dom/client");
const { PleiadesConfig } = await import("../src/react-app/domains/settings/pleiades-config");

const SERVER = "https://pleiades.test";
const KEY = "sk-test-not-a-real-key";
const realFetch = globalThis.fetch;

beforeAll(() => setLocale("en"));
afterAll(() => {
  setLocale("pt-BR");
  globalThis.fetch = realFetch;
  GlobalRegistrator.unregister();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Gateway = { keys: Array<string | null>; quota: () => Response };

function installGateway(options: { acceptedKey?: string; quota?: () => Response } = {}): Gateway {
  const gateway: Gateway = {
    keys: [],
    quota: options.quota ?? (() => json({ error: "internal_error", message: "x" }, 500)),
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = (init?.headers as Record<string, string> | undefined)?.["Authorization"] ?? null;
    gateway.keys.push(auth);
    if (url.endsWith("/v1/app-version")) return json({ server: "pleiades", version: "1.0.0" });
    const accepted = options.acceptedKey && auth === `Bearer ${options.acceptedKey}`;
    if (!accepted) return json({ error: "invalid_token", message: "Invalid API key." }, 401);
    if (url.endsWith("/models")) {
      return json({
        data: [
          { id: "qwen3:32b", pleiades: { multiplier: 3 } },
          { id: "auto", pleiades: { multiplier: 1 } },
        ],
      });
    }
    if (url.endsWith("/v1/pleiades/quota")) return gateway.quota();
    return json({ error: "not_found", message: "x" }, 404);
  }) as typeof fetch;
  return gateway;
}

async function mount(props: {
  onInstall?: (input: { modelId: string; setDefault: boolean }) => void;
  onSaveApiKey?: (providerId: string, key: string) => Promise<void>;
  events?: string[];
}) {
  const events = props.events ?? [];
  const queryClient = new QueryClient({ defaultOptions: { queries: { networkMode: "always" } } });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <PleiadesConfig
          busy={false}
          status={null}
          error={null}
          onInstall={(input) => {
            events.push(`install:${input.modelId}`);
            props.onInstall?.(input);
          }}
          onSaveApiKey={async (providerId, key) => {
            events.push(`key:${providerId}`);
            await props.onSaveApiKey?.(providerId, key);
          }}
        />
      </QueryClientProvider>,
    );
  });
  return {
    container,
    events,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

async function type(container: HTMLElement, id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function settle() {
  // Debounce de 500 ms da sonda, depois espera a consulta terminar.
  const sleep = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  await sleep(600);
  for (let i = 0; i < 30 && document.body.textContent?.includes("Checking Pleiades"); i += 1) {
    await sleep(50);
  }
  await sleep(100);
}

function addButton(container: HTMLElement) {
  return [...container.querySelectorAll("button")].find((button) =>
    /Add .*to all workspaces/.test(button.textContent ?? ""),
  )!;
}

describe("PleiadesConfig credencial e estados", () => {
  test("com chave aceita: grava a credencial do provedor e o bloco, com auto como padrão", async () => {
    const gateway = installGateway({
      acceptedKey: KEY,
      quota: () => json({ windows: { "5h": { used: 10, limit: 100, exceeded: false } } }),
    });
    const saved: Array<[string, string]> = [];
    const view = await mount({ onSaveApiKey: async (id, key) => void saved.push([id, key]) });
    await type(view.container, "pleiades-app-key", KEY);
    await type(view.container, "pleiades-base-url", SERVER);
    await settle();

    expect(gateway.keys).toContain(`Bearer ${KEY}`);
    expect(view.container.textContent).toContain("×3");
    expect(view.container.querySelector("[data-testid='pleiades-quota']")).not.toBeNull();
    expect(view.container.textContent).toContain("Used for inference and stored on this device.");
    expect(addButton(view.container).disabled).toBe(false);

    await act(async () => addButton(view.container).click());
    expect(saved).toEqual([["pleiades", KEY]]);
    expect(view.events).toEqual(["key:pleiades", "install:auto"]);
    await view.unmount();
  });

  test("chave recusada pelo gateway: botão desabilitado e mensagem de chave recusada", async () => {
    installGateway({ acceptedKey: "outra" });
    const view = await mount({});
    await type(view.container, "pleiades-app-key", KEY);
    await type(view.container, "pleiades-base-url", SERVER);
    await settle();

    expect(view.container.textContent).toContain("Pleiades refused this key");
    expect(view.container.textContent).not.toContain("Pleiades not reachable");
    expect(addButton(view.container)?.disabled ?? true).toBe(true);
    await view.unmount();
  });

  test("falha ao gravar a credencial: mostra o erro, mantém a chave e não escreve o bloco", async () => {
    installGateway({ acceptedKey: KEY });
    const view = await mount({
      onSaveApiKey: async () => {
        throw new Error("disk full");
      },
    });
    await type(view.container, "pleiades-app-key", KEY);
    await type(view.container, "pleiades-base-url", SERVER);
    await settle();
    await act(async () => addButton(view.container).click());

    expect(view.events).toEqual(["key:pleiades"]);
    expect(view.container.textContent).toContain("Could not save the key on this device");
    expect(view.container.querySelector<HTMLInputElement>("#pleiades-app-key")!.value).toBe(KEY);
    await view.unmount();
  });

  test("falha na leitura da cota oculta o bloco sem afetar a configuração", async () => {
    installGateway({ acceptedKey: KEY });
    const view = await mount({});
    await type(view.container, "pleiades-app-key", KEY);
    await type(view.container, "pleiades-base-url", SERVER);
    await settle();

    expect(view.container.querySelector("[data-testid='pleiades-quota']")).toBeNull();
    expect(addButton(view.container).disabled).toBe(false);
    await view.unmount();
  });
});
