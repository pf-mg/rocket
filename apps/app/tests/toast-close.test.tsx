/** @jsxImportSource react */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createRoot } from "react-dom/client";

import { setLocale } from "../src/i18n";

GlobalRegistrator.register({ url: "http://localhost/" });
globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0)) as typeof requestAnimationFrame;
globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof cancelAnimationFrame;

const { Toaster, toast } = await import("../src/components/ui/sonner");

beforeAll(() => setLocale("en"));
afterAll(() => {
  setLocale("pt-BR");
  GlobalRegistrator.unregister();
});

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("toast close button", () => {
  test("clicking the X dismisses the custom toast", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    root.render(<Toaster />);

    await wait(50);
    toast.success("Toast under test");
    await wait(100);

    const button = document.querySelector<HTMLButtonElement>("[data-sonner-toast] button[aria-label='Close']");
    expect(button).not.toBeNull();

    button!.click();
    await wait(500);

    const toastElement = document.querySelector<HTMLElement>("[data-sonner-toast]");
    expect(toastElement === null || toastElement.style.display === "none").toBe(true);

    root.unmount();
    container.remove();
    await wait(200);
  });
});
