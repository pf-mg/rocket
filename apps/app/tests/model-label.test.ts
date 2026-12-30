import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { modelLabel } from "../src/lib/model-label";
import { resolveModelDisplayName } from "../src/app/utils";

/**
 * Feature: language-theme-standardization, Property 6: The Auto label.
 * Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6.
 */
describe("modelLabel", () => {
  test("Property 6: Auto if and only if the identifier is exactly `auto`", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constant("auto"), fc.constantFrom("Auto", "AUTO", "auto ", " auto", "my-auto-tuner", "autopilot", ""), fc.string()),
        fc.option(fc.string({ minLength: 1 }), { nil: undefined }),
        (id, name) => {
          const model = { id, name };
          const label = modelLabel(model);
          if (id === "auto") expect(label).toBe("Auto");
          else expect(label).toBe(name ?? id);
          expect(model.id).toBe(id);
        },
      ),
      { numRuns: 200 },
    );
  });

  test("a server name spelled auto, passed as the identifier, shows Auto", () => {
    expect(modelLabel({ id: "auto", name: "auto" })).toBe("Auto");
  });

  test("another model that contains the letters auto is unchanged", () => {
    expect(modelLabel({ id: "my-auto-tuner", name: "my-auto-tuner" })).toBe("my-auto-tuner");
  });

  test("the display-name helper of the app also gives Auto", () => {
    expect(resolveModelDisplayName("auto")).toBe("Auto");
  });
});
