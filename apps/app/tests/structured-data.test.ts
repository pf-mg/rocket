import { afterAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

import {
  jsonPathForIndex,
  jsonPathForKey,
  parseStructuredJson,
  parseStructuredXml,
  structuredDataKindForPath,
  xmlPathForAttribute,
  xmlPathForChild,
} from "../src/react-app/domains/session/artifacts/structured-data";

GlobalRegistrator.register({ url: "http://localhost/" });

afterAll(() => {
  GlobalRegistrator.unregister();
});

describe("structured data tree", () => {
  test("detects JSON, JSONC, and XML artifacts", () => {
    expect(structuredDataKindForPath("config.json")).toBe("json");
    expect(structuredDataKindForPath("config.JSONC")).toBe("jsonc");
    expect(structuredDataKindForPath("config.xml")).toBe("xml");
    expect(structuredDataKindForPath("config.yaml")).toBeNull();
  });

  test("parses JSONC with comments and trailing commas", () => {
    const parsed = parseStructuredJson(`{
      // comment
      "nome": "Rocket",
      "itens": [1, 2,],
    }`);

    expect(parsed).toEqual({
      ok: true,
      value: { nome: "Rocket", itens: [1, 2] },
    });
  });

  test("reports invalid JSON without throwing", () => {
    const parsed = parseStructuredJson('{"nome": ');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.length).toBeGreaterThan(0);
  });

  test("parses XML elements, attributes, text, and children", () => {
    const parsed = parseStructuredXml(`
      <config environment="dev">
        <server host="localhost" port="8080" />
        texto
      </config>
    `);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.value.name).toBe("config");
    expect(parsed.value.attributes).toEqual([{ name: "environment", value: "dev" }]);
    expect(parsed.value.text).toBe("texto");
    expect(parsed.value.children[0]).toMatchObject({
      name: "server",
      attributes: [
        { name: "host", value: "localhost" },
        { name: "port", value: "8080" },
      ],
    });
  });

  test("builds stable JSON and XML paths", () => {
    expect(jsonPathForKey("$", "nome")).toBe("$.nome");
    expect(jsonPathForKey("$", "nome composto")).toBe('$["nome composto"]');
    expect(jsonPathForIndex("$.itens", 2)).toBe("$.itens[2]");
    expect(xmlPathForChild("/config", "server", 2)).toBe("/config/server[2]");
    expect(xmlPathForAttribute("/config/server[2]", "host")).toBe("/config/server[2]/@host");
  });
});
