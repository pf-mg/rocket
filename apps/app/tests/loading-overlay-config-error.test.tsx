/** @jsxImportSource react */
// Tela de falha de inicialização com diagnóstico de configuração do motor (spec rocket-independence,
// tarefa 1.18; requisitos 7.1 a 7.3). O diagnóstico usa o parser real do desktop; o texto de entrada
// é a saída real do motor 1.18.x capturada no teste de integração do desktop.
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { diagnoseEngineConfigError } from "../../desktop/electron/engine-config-error.mjs";

GlobalRegistrator.register({ url: "http://localhost/" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// O provider de política do desktop depende de login e rede; a tela só lê `config` e `refreshFresh`.
// A referência é estável: a tela usa `config` e `refreshFresh` como dependências de efeito.
const desktopConfigStore = { config: {}, refreshFresh: async () => ({}) };
mock.module("../src/react-app/domains/cloud/desktop-config-provider", () => ({
  useDesktopConfig: () => desktopConfigStore,
}));

const { setLocale } = await import("../src/i18n");
const { BootStateProvider, useBootState } = await import("../src/react-app/shell/boot-state");
const { LoadingOverlay } = await import("../src/react-app/shell/loading-overlay");

const USER_DATA = "C:\\Users\\Test\\AppData\\Roaming\\Rocket";
const OWNED_FILE = `${USER_DATA}\\engine\\config\\opencode\\opencode.json`;
const EXTERNAL_FILE = "C:\\Users\\Test\\.config\\opencode\\opencode.json";

function engineOutput(file: string) {
  return [
    "OpenCode server exited with code 1",
    `\u001b[91m\u001b[1mError: \u001b[0mConfiguration is invalid at ${file}`,
    '↳ Expected boolean | "notify" | undefined, got 5 autoupdate',
    '↳ Expected { readonly "type": "local", ... } | { readonly "type": "remote", ... }, got {} mcp.servers',
    "↳ Missing key mcp.servers.enabled",
    "",
  ].join("\n");
}

type Calls = { open: string[]; restore: string[] };

function installBridge(calls: Calls) {
  (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
    engineConfig: {
      diagnose: async (output: string) => diagnoseEngineConfigError(output, { userDataPath: USER_DATA, platform: "win32", env: {}, homeDir: "C:\\Users\\Test" }),
      openFile: async (output: string) => {
        calls.open.push(output);
        return { ok: true };
      },
      restoreDefault: async (output: string) => {
        calls.restore.push(output);
        return { ok: true, backup: `${OWNED_FILE}.bak-test` };
      },
    },
    recovery: { list: async () => ({ ok: true, releases: [] }) },
  };
  // Sem política de recuperação remota: evita consulta de rede na tela.
  (window as unknown as { __openworkRecoveryControl: boolean }).__openworkRecoveryControl = true;
}

function Fail({ message }: { message: string }) {
  const { setError } = useBootState();
  useEffect(() => setError(message), [message, setError]);
  return null;
}

async function wait(ms = 50) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

let container: HTMLDivElement;
let root: Root;

async function renderFailure(message: string) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <BootStateProvider>
        <Fail message={message} />
        <LoadingOverlay />
      </BootStateProvider>,
    );
  });
  await wait();
}

function buttonLabels() {
  return Array.from(container.querySelectorAll("button")).map((button) => button.textContent?.trim());
}

function button(label: string) {
  return Array.from(container.querySelectorAll("button")).find((candidate) => candidate.textContent?.trim() === label);
}

beforeAll(() => setLocale("pt-BR"));
afterAll(() => {
  GlobalRegistrator.unregister();
});

describe("tela de falha com erro de configuração do motor", () => {
  test("arquivo do Rocket: mostra arquivo, trechos e as duas ações", async () => {
    const calls: Calls = { open: [], restore: [] };
    installBridge(calls);
    const message = engineOutput(OWNED_FILE);
    await renderFailure(message);

    const text = container.textContent ?? "";
    expect(text).toContain("Rocket não conseguiu iniciar");
    expect(text).not.toContain("OpenWork");
    expect(text).toContain(OWNED_FILE);
    expect(text).toContain("got 5 autoupdate");
    expect(text).toContain("Missing key mcp.servers.enabled");
    expect(buttonLabels()).toEqual(
      expect.arrayContaining(["Abrir arquivo", "Restaurar configuração padrão", "Escolher outra versão"]),
    );

    await act(async () => button("Abrir arquivo")!.click());
    await act(async () => button("Restaurar configuração padrão")!.click());
    await wait();
    expect(calls.open).toEqual([message]);
    expect(calls.restore).toEqual([message]);
    expect(container.textContent).toContain("Configuração restaurada");

    await act(async () => root.unmount());
    container.remove();
  });

  test("arquivo fora do Rocket: mostra o trecho, sem Abrir arquivo nem Restaurar", async () => {
    const calls: Calls = { open: [], restore: [] };
    installBridge(calls);
    await renderFailure(engineOutput(EXTERNAL_FILE));

    const text = container.textContent ?? "";
    expect(text).toContain(EXTERNAL_FILE);
    expect(text).toContain("got 5 autoupdate");
    const labels = buttonLabels();
    expect(labels).not.toContain("Abrir arquivo");
    expect(labels).not.toContain("Restaurar configuração padrão");
    expect(labels).toContain("Escolher outra versão");

    await act(async () => root.unmount());
    container.remove();
  });

  test("erro sem o formato do motor: sem bloco de configuração nem ações", async () => {
    installBridge({ open: [], restore: [] });
    await renderFailure("OpenCode server exited with code 1");

    const labels = buttonLabels();
    expect(labels).not.toContain("Abrir arquivo");
    expect(labels).not.toContain("Restaurar configuração padrão");
    expect(container.textContent).not.toContain("Há um erro de configuração");
    expect(container.textContent).toContain("Volte para uma versão que funcione");

    await act(async () => root.unmount());
    container.remove();
  });
});
