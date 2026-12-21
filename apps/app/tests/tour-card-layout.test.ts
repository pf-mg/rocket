import { describe, expect, test } from "bun:test";

import { computeTourCardLayout, type TourRect } from "../src/react-app/domains/help/tour-card-layout";

const browserPanel: TourRect = {
  top: 77,
  left: 523,
  width: 712,
  height: 573,
  bottom: 650,
  right: 1235,
};

describe("tour card layout", () => {
  test("moves a toolbar card to the left of the native browser area", () => {
    const layout = computeTourCardLayout({
      windowWidth: 1250,
      windowHeight: 650,
      targetRect: {
        top: 33,
        left: 523,
        width: 712,
        height: 44,
        bottom: 77,
        right: 1235,
      },
      avoidRect: browserPanel,
    });

    expect(layout).toEqual({ top: 33, left: 167, width: 340 });
    expect((layout?.left ?? 0) + (layout?.width ?? 0)).toBeLessThan(browserPanel.left);
  });

  test("keeps a centered card visible to the left of the browser", () => {
    const layout = computeTourCardLayout({
      windowWidth: 1250,
      windowHeight: 650,
      targetRect: null,
      avoidRect: browserPanel,
    });

    expect(layout).toEqual({ top: 220, left: 167, width: 340 });
  });

  test("keeps the card inside the viewport even when the target scrolled above it", () => {
    const layout = computeTourCardLayout({
      windowWidth: 1250,
      windowHeight: 650,
      targetRect: {
        top: -120,
        left: 400,
        width: 600,
        height: 44,
        bottom: -76,
        right: 1000,
      },
    });

    expect(layout).toEqual({ top: 16, left: 530, width: 340 });
  });

  test("keeps the regular behavior when there is no native browser panel", () => {
    expect(computeTourCardLayout({
      windowWidth: 1250,
      windowHeight: 650,
      targetRect: null,
    })).toBeUndefined();

    const layout = computeTourCardLayout({
      windowWidth: 1250,
      windowHeight: 650,
      targetRect: {
        top: 100,
        left: 20,
        width: 40,
        height: 40,
        bottom: 140,
        right: 60,
      },
    });
    expect(layout).toEqual({ top: 156, left: 16, width: 340 });
  });
});
