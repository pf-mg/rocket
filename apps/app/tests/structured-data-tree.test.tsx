/** @jsxImportSource react */
import { afterAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { renderToStaticMarkup } from "react-dom/server";

import { StructuredDataTree } from "../src/react-app/domains/session/artifacts/structured-data-tree";

GlobalRegistrator.register({ url: "http://localhost/" });

afterAll(() => {
  GlobalRegistrator.unregister();
});

describe("structured data tree view", () => {
  test("renders JSON keys and container summaries", () => {
    const html = renderToStaticMarkup(
      <StructuredDataTree
        content={'{"nome":"Rocket","itens":[1,2]}'}
        kind="json"
        onShowCode={() => {}}
      />,
    );

    expect(html).toContain("nome");
    expect(html).toContain("Rocket");
    expect(html).toContain("[2]");
    expect(html).toContain("Expandir tudo");
  });

  test("renders XML elements and attributes", () => {
    const html = renderToStaticMarkup(
      <StructuredDataTree
        content={'<config environment="dev"><server host="localhost" /></config>'}
        kind="xml"
        onShowCode={() => {}}
      />,
    );

    expect(html).toContain("config");
    expect(html).toContain("server");
    expect(html).toContain("@environment");
  });
});
