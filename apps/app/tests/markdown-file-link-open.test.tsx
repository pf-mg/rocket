/** @jsxImportSource react */
import { afterAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";

import type { OpenTargetOptions } from "../src/lib/target-provider";
import type { OpenTarget } from "../src/react-app/domains/session/artifacts/open-target";

GlobalRegistrator.register({ url: "http://localhost/" });
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = ((cb: (time: number) => void) => setTimeout(() => cb(Date.now()), 0)) as typeof requestAnimationFrame;
globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof cancelAnimationFrame;

const { MarkdownBlock } = await import("../src/components/markdown/markdown");
const { OpenTargetProvider } = await import("../src/lib/target-provider");
const { PlatformProvider, createDefaultPlatform } = await import("../src/react-app/kernel/platform");
const { WorkspaceProvider } = await import("../src/react-app/shell/workspace-provider");
const { setLocale } = await import("../src/i18n");

afterAll(() => {
  GlobalRegistrator.unregister();
});

const REPORT = "relatorio-gerencial-mensal_2026-10.pdf";

const KNOWN_TARGET: OpenTarget = {
  id: "file:doc/known.pdf",
  kind: "file",
  value: "doc/known.pdf",
  name: "known.pdf",
  preview: "pdf",
  confidence: 95,
  reason: "write tool metadata",
  exists: true,
};

async function renderMarkdown(markdown: string, openTargets: OpenTarget[]) {
  const opened: OpenTarget[] = [];
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <OpenTargetProvider openTargets={openTargets} onOpenTarget={(target) => opened.push(target)}>
        <MarkdownBlock text={markdown} />
      </OpenTargetProvider>,
    );
  });

  return {
    container,
    opened,
    async cleanup() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function clickAnchor(container: HTMLElement) {
  const anchor = container.querySelector("a[data-openwork-link-href]");
  expect(anchor).not.toBeNull();
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  anchor!.dispatchEvent(event);
  return event;
}

describe("markdown file links", () => {
  test("opens a workspace file that has no verified open target instead of navigating", async () => {
    const view = await renderMarkdown(`[${REPORT}](${REPORT})`, [KNOWN_TARGET]);

    const event = clickAnchor(view.container);

    expect(event.defaultPrevented).toBe(true);
    expect(view.opened).toHaveLength(1);
    expect(view.opened[0]?.kind).toBe("file");
    expect(view.opened[0]?.value).toBe(REPORT);
    expect(view.opened[0]?.preview).toBe("pdf");

    await view.cleanup();
  });

  test("still opens a verified open target", async () => {
    const view = await renderMarkdown("[known](doc/known.pdf)", [KNOWN_TARGET]);

    const event = clickAnchor(view.container);

    expect(event.defaultPrevented).toBe(true);
    expect(view.opened).toHaveLength(1);
    expect(view.opened[0]?.id).toBe(KNOWN_TARGET.id);

    await view.cleanup();
  });

  test("leaves external links to the browser", async () => {
    const view = await renderMarkdown("[OpenWork](https://openworklabs.com/report.pdf)", [KNOWN_TARGET]);

    const event = clickAnchor(view.container);

    expect(event.defaultPrevented).toBe(false);
    expect(view.opened).toHaveLength(0);

    await view.cleanup();
  });
});

describe("file link menu", () => {
  async function openMenu(href: string) {
    setLocale("pt-BR");
    const opened: { target: OpenTarget; options?: OpenTargetOptions }[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const platform = createDefaultPlatform();
    await act(async () => {
      root.render(
        <PlatformProvider value={{ ...platform, capabilities: { ...platform.capabilities, revealInFileManager: true } }}>
          <WorkspaceProvider client={null} selectedWorkspaceRoot="/work/notas">
            <OpenTargetProvider openTargets={[]} onOpenTarget={(target, options) => opened.push({ target, options })}>
              <MarkdownBlock text={`[Módulo 1](${href})`} />
            </OpenTargetProvider>
          </WorkspaceProvider>
        </PlatformProvider>,
      );
    });
    const toggle = async () => {
      await act(async () => {
        container.querySelector("[data-openwork-link-chevron]")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
    };
    const items = () => Array.from(document.querySelectorAll<HTMLButtonElement>("body > div.fixed button"));
    await toggle();
    return {
      opened,
      labels: () => items().map((item) => item.textContent?.trim()),
      async choose(label: string) {
        if (!items().length) await toggle();
        await act(async () => items().find((item) => item.textContent?.trim() === label)!.click());
      },
      async cleanup() {
        await act(async () => root.unmount());
        container.remove();
        setLocale("en");
      },
    };
  }

  test("translates the options and sends the decoded file name", async () => {
    const menu = await openMenu("2026-12-26%20Estudo%20-%20M%C3%B3dulo%201.md");
    expect(menu.labels()).toEqual(["Abrir no aplicativo padrão", "Abrir no painel", "Mostrar na pasta"]);

    await menu.choose("Abrir no aplicativo padrão");
    await menu.choose("Abrir no painel");
    await menu.choose("Mostrar na pasta");

    expect(menu.opened.map(({ target }) => target.value)).toEqual(Array(3).fill("2026-12-26 Estudo - Módulo 1.md"));
    expect(menu.opened.map(({ options }) => options)).toEqual([{ external: true }, undefined, { external: true, reveal: true }]);
    await menu.cleanup();
  });

  test("leaves the panel option out for files the workspace cannot read", async () => {
    const menu = await openMenu("</Users/ana/Outras notas/Módulo 1.md>");
    expect(menu.labels()).toEqual(["Abrir no aplicativo padrão", "Mostrar na pasta"]);
    await menu.cleanup();
  });
});
