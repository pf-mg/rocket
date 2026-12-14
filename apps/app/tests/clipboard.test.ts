import { afterEach, describe, expect, test } from "bun:test";

import { writeRichClipboard } from "../src/lib/clipboard";

const previousClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const previousClipboardItem = Object.getOwnPropertyDescriptor(globalThis, "ClipboardItem");

class FakeClipboardItem {
  constructor(readonly items: Record<string, Blob | string | Promise<Blob | string>>) {}
}

function restoreGlobals() {
  if (previousClipboard) Object.defineProperty(navigator, "clipboard", previousClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");

  if (previousClipboardItem) Object.defineProperty(globalThis, "ClipboardItem", previousClipboardItem);
  else Reflect.deleteProperty(globalThis, "ClipboardItem");
}

afterEach(restoreGlobals);

describe("writeRichClipboard", () => {
  test("writes HTML and plain text in the same clipboard entry", async () => {
    const writes: FakeClipboardItem[][] = [];
    const textWrites: string[] = [];

    Object.defineProperty(globalThis, "ClipboardItem", { configurable: true, value: FakeClipboardItem });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async (items: FakeClipboardItem[]) => {
          writes.push(items);
        },
        writeText: async (text: string) => {
          textWrites.push(text);
        },
      },
    });

    const success = await writeRichClipboard({ html: "<h1>Título</h1>", text: "# Título" });

    expect(success).toBe(true);
    expect(textWrites).toEqual([]);
    expect(writes).toHaveLength(1);

    const items = writes[0][0].items;
    expect(Object.keys(items)).toEqual(["text/html", "text/plain"]);
    expect(await (items["text/html"] as Blob).text()).toBe("<h1>Título</h1>");
    expect(await (items["text/plain"] as Blob).text()).toBe("# Título");
  });

  test("falls back to plain text when the rich write is rejected", async () => {
    const textWrites: string[] = [];

    Object.defineProperty(globalThis, "ClipboardItem", { configurable: true, value: FakeClipboardItem });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async () => {
          throw new Error("rich clipboard unsupported");
        },
        writeText: async (text: string) => {
          textWrites.push(text);
        },
      },
    });

    const success = await writeRichClipboard({ html: "<p>Oi</p>", text: "Oi" });

    expect(success).toBe(true);
    expect(textWrites).toEqual(["Oi"]);
  });

  test("uses plain text when ClipboardItem is unavailable", async () => {
    const textWrites: string[] = [];

    Reflect.deleteProperty(globalThis, "ClipboardItem");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          textWrites.push(text);
        },
      },
    });

    const success = await writeRichClipboard({ html: "<p>Oi</p>", text: "Oi" });

    expect(success).toBe(true);
    expect(textWrites).toEqual(["Oi"]);
  });
});
