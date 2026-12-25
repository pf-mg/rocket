/** @jsxImportSource react */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";

import { currentLocale, setLocale } from "../src/i18n";

GlobalRegistrator.register({ url: "http://localhost/" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// React DOM probes the DOM when it loads, so import it after registration.
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CreateWorkspaceModal } = await import("../src/react-app/domains/workspace/create-workspace-modal");
const { ShellConfigProvider } = await import("../src/react-app/shell/shell-config");

const initialLocale = currentLocale();
beforeAll(() => setLocale("pt-BR"));
afterAll(() => {
  setLocale(initialLocale);
  GlobalRegistrator.unregister();
});

let root: Root;
let nextFolder = "";
let confirmed: Array<{ folder: string | null; name: string | null | undefined }> = [];

beforeEach(async () => {
  confirmed = [];
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <ShellConfigProvider>
        <CreateWorkspaceModal
          open
          onClose={() => {}}
          onPickFolder={async () => nextFolder}
          onConfirm={(_preset, folder, options) => confirmed.push({ folder, name: options?.name })}
        />
      </ShellConfigProvider>,
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

function nameInput() {
  const label = [...document.querySelectorAll("label")].find((el) => el.textContent?.includes("Nome do workspace"));
  return label!.querySelector("input")!;
}

async function pick(folder: string) {
  nextFolder = folder;
  await act(async () => {
    document.querySelector<HTMLButtonElement>("[data-tour='create-workspace-folder']")!.click();
    // The modal waits one animation frame before opening the picker.
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

async function type(value: string) {
  const input = nameInput();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function openWithFolder(folder: string) {
  await act(async () => {
    root.render(
      <ShellConfigProvider>
        <CreateWorkspaceModal
          key="preselected"
          open
          initialFolder={folder}
          onClose={() => {}}
          onPickFolder={async () => nextFolder}
          onConfirm={(_preset, picked, options) => confirmed.push({ folder: picked, name: options?.name })}
        />
      </ShellConfigProvider>,
    );
  });
}

async function submit() {
  await act(async () => {
    document.querySelector<HTMLButtonElement>("[data-tour='create-workspace-confirm']")!.click();
  });
}

describe("workspace name on creation", () => {
  test("suggests the folder name and follows the folder until edited", async () => {
    expect(nameInput().value).toBe("");
    await pick("/home/demo/Relatórios");
    expect(nameInput().value).toBe("Relatórios");
    await pick("C:\\Users\\demo\\Contratos\\");
    expect(nameInput().value).toBe("Contratos");
  });

  test("submits the typed name and keeps it when the folder changes", async () => {
    await pick("/home/demo/docs");
    await type("  Projeto Aurora ");
    await pick("/home/demo/outra");
    await submit();
    expect(confirmed).toEqual([{ folder: "/home/demo/outra", name: "Projeto Aurora" }]);
  });

  test("opens with the folder picked on the welcome screen and lets the name be edited", async () => {
    await openWithFolder("/home/demo/Contratos");
    expect(nameInput().value).toBe("Contratos");
    await type("Jurídico");
    await submit();
    expect(confirmed).toEqual([{ folder: "/home/demo/Contratos", name: "Jurídico" }]);
  });

  test("a cleared field can stay blank and falls back to the folder name", async () => {
    await pick("/home/demo/docs");
    await type("");
    expect(nameInput().value).toBe("");
    expect(nameInput().placeholder).toBe("docs");
    await submit();
    expect(confirmed).toEqual([{ folder: "/home/demo/docs", name: null }]);
    await pick("/home/demo/outra");
    expect(nameInput().value).toBe("outra");
  });
});
