import type { OfficeFrameCommand, OfficeFrameEvent } from "./office-frame-protocol";

export type OfficeRenderer = {
  open(data: ArrayBuffer, root: HTMLElement, scroll: HTMLElement): Promise<void>;
  zoom(zoom: number | null): void;
};

export function sendToApp(event: OfficeFrameEvent) {
  // The parent's origin is unknown to an opaque-origin frame. Nothing sent here is secret.
  window.parent.postMessage(event, "*");
}

export function runOfficeFrame(renderer: OfficeRenderer) {
  const root = document.getElementById("root");
  const scroll = document.getElementById("scroll");
  if (!root || !scroll) throw new Error("Office frame markup is missing.");

  // No document link may navigate the frame; the app decides what to open.
  const onLink = (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href") ?? link.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? "";
    if (href.startsWith("#")) {
      const id = href.slice(1);
      if (id) document.getElementById(id)?.scrollIntoView();
      return;
    }
    if (href) sendToApp({ type: "link", url: href });
  };
  document.addEventListener("click", onLink, true);
  document.addEventListener("auxclick", onLink, true);
  document.addEventListener("submit", (event) => event.preventDefault(), true);

  let opened = false;
  window.addEventListener("message", (event: MessageEvent<OfficeFrameCommand>) => {
    if (event.source !== window.parent) return;
    const command = event.data;
    if (command.type === "zoom") {
      renderer.zoom(command.zoom);
      return;
    }
    if (command.type !== "open" || opened) return;
    opened = true;
    renderer.open(command.data, root, scroll).then(
      () => sendToApp({ type: "loaded" }),
      (error) => {
        console.error("Office preview failed", error);
        sendToApp({ type: "failed" });
      },
    );
  });
  sendToApp({ type: "ready" });
}
