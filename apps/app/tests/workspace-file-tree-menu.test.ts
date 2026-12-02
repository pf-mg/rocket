import { describe, expect, test } from "bun:test";

import {
  computeContextMenuShift,
  CONTEXT_MENU_VIEWPORT_MARGIN,
} from "../src/react-app/domains/session/artifacts/workspace-file-tree";

const bounds = { top: 0, left: 0, right: 400, bottom: 300 };

describe("workspace file tree context menu placement", () => {
  test("leaves menus that already fit untouched", () => {
    const rect = { top: 20, left: 20, right: 160, bottom: 170 };
    expect(computeContextMenuShift(rect, bounds)).toEqual({ x: 0, y: 0 });
  });

  test("lifts menus that would be clipped by the bottom edge", () => {
    // A five-item menu anchored near the bottom of the tree host.
    const rect = { top: 240, left: 20, right: 160, bottom: 390 };
    const shift = computeContextMenuShift(rect, bounds);
    expect(shift.y).toBe(300 - CONTEXT_MENU_VIEWPORT_MARGIN - rect.bottom);
    expect(rect.bottom + shift.y).toBe(300 - CONTEXT_MENU_VIEWPORT_MARGIN);
    expect(shift.x).toBe(0);
  });

  test("slides menus left when the right edge is not wide enough", () => {
    const rect = { top: 20, left: 340, right: 520, bottom: 170 };
    const shift = computeContextMenuShift(rect, bounds);
    expect(shift.x).toBe(400 - CONTEXT_MENU_VIEWPORT_MARGIN - rect.right);
    expect(rect.right + shift.x).toBe(400 - CONTEXT_MENU_VIEWPORT_MARGIN);
    expect(shift.y).toBe(0);
  });

  test("pins the top-left corner when the menu is wider than the bounds", () => {
    const rect = { top: 20, left: 10, right: 600, bottom: 170 };
    const shift = computeContextMenuShift(rect, bounds);
    expect(rect.left + shift.x).toBe(CONTEXT_MENU_VIEWPORT_MARGIN);
  });
});
