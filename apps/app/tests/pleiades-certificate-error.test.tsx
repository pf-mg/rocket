/** @jsxImportSource react */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { setLocale } from "../src/i18n";

GlobalRegistrator.register({ url: "http://localhost/" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { PleiadesCertificateErrorBridge } = await import(
  "../src/react-app/domains/settings/pleiades-certificate-error"
);

beforeAll(() => setLocale("en"));
afterAll(() => {
  setLocale("pt-BR");
  GlobalRegistrator.unregister();
});

const win = globalThis as unknown as { __OPENWORK_ELECTRON__?: unknown };

async function mount(bridge: unknown) {
  win.__OPENWORK_ELECTRON__ = bridge ? { pleiadesTls: bridge } : undefined;
  (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__ = win.__OPENWORK_ELECTRON__;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<PleiadesCertificateErrorBridge />);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("PleiadesCertificateErrorBridge", () => {
  test("shows host and reason, and offers only a dismiss action", async () => {
    let dismissed = 0;
    const view = await mount({
      getLastError: async () => ({ host: "pleiades.example.org", reason: "ERR_CERT_AUTHORITY_INVALID" }),
      onError: () => () => {},
      dismissError: async () => {
        dismissed += 1;
      },
    });

    const alert = view.container.querySelector("[data-testid='pleiades-certificate-error']");
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain("pleiades.example.org");
    expect(alert!.textContent).toContain("ERR_CERT_AUTHORITY_INVALID");

    const buttons = alert!.querySelectorAll("button");
    expect(buttons.length).toBe(1);
    expect(buttons[0]!.textContent).toBe("Dismiss");
    expect(alert!.querySelectorAll("a, input, [role='button']").length).toBe(0);

    await act(async () => {
      buttons[0]!.click();
    });
    expect(dismissed).toBe(1);
    expect(view.container.querySelector("[data-testid='pleiades-certificate-error']")).toBeNull();
    await view.unmount();
  });

  test("shows an error pushed by the main process", async () => {
    let push: ((error: { host: string; reason: string }) => void) | undefined;
    const view = await mount({
      getLastError: async () => null,
      onError: (callback: (error: { host: string; reason: string }) => void) => {
        push = callback;
        return () => {};
      },
      dismissError: async () => {},
    });
    expect(view.container.querySelector("[data-testid='pleiades-certificate-error']")).toBeNull();

    await act(async () => push?.({ host: "192.0.2.5", reason: "ERR_CERT_DATE_INVALID" }));
    const text = view.container.textContent ?? "";
    expect(text).toContain("192.0.2.5");
    expect(text).toContain("ERR_CERT_DATE_INVALID");
    expect(view.container.querySelectorAll("button").length).toBe(1);
    await view.unmount();
  });

  test("renders nothing outside the desktop app", async () => {
    const view = await mount(undefined);
    expect(view.container.innerHTML).toBe("");
    await view.unmount();
  });
});
