export type TourRect = {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
};

export type TourCardLayout = {
  top: number;
  left: number;
  width: number;
};

const MARGIN = 16;
const CARD_WIDTH = 340;
const ESTIMATED_HEIGHT = 210;

function intersects(
  left: { top: number; left: number; bottom: number; right: number },
  right: { top: number; left: number; bottom: number; right: number },
) {
  return left.right > right.left
    && left.left < right.right
    && left.bottom > right.top
    && left.top < right.bottom;
}

/**
 * Places the tour card near its target. When a native browser view is visible,
 * its DOM rect is passed as `avoidRect` because the WebContentsView paints
 * above all renderer layers; the card is moved to the left of that rect so it
 * stays visible.
 */
export function computeTourCardLayout(input: {
  windowWidth: number;
  windowHeight: number;
  targetRect: TourRect | null;
  avoidRect?: TourRect | null;
}): TourCardLayout | undefined {
  const { windowWidth, windowHeight, targetRect } = input;
  const cardWidth = Math.min(CARD_WIDTH, windowWidth - MARGIN * 2);
  const avoid = input.avoidRect && input.avoidRect.width > 0 && input.avoidRect.height > 0
    ? input.avoidRect
    : null;
  const maxLeft = windowWidth - cardWidth - MARGIN;
  const leftOfAvoid = avoid
    ? Math.min(Math.max(MARGIN, avoid.left - cardWidth - MARGIN), maxLeft)
    : MARGIN;
  const centeredTop = Math.max(MARGIN, Math.round((windowHeight - ESTIMATED_HEIGHT) / 2));

  if (!targetRect) {
    if (!avoid) return undefined;
    return { top: centeredTop, left: leftOfAvoid, width: cardWidth };
  }

  const preferBelow = targetRect.bottom + MARGIN + ESTIMATED_HEIGHT <= windowHeight;
  let top = Math.max(
    MARGIN,
    preferBelow
      ? Math.min(targetRect.bottom + MARGIN, windowHeight - ESTIMATED_HEIGHT - MARGIN)
      : Math.max(MARGIN, targetRect.top - MARGIN - ESTIMATED_HEIGHT),
  );
  let left = Math.min(
    Math.max(MARGIN, targetRect.left + targetRect.width / 2 - cardWidth / 2),
    maxLeft,
  );

  if (avoid) {
    const candidate = {
      top,
      left,
      bottom: top + ESTIMATED_HEIGHT,
      right: left + cardWidth,
    };
    if (intersects(candidate, avoid)) {
      left = leftOfAvoid;
      top = Math.max(MARGIN, Math.min(targetRect.top, windowHeight - ESTIMATED_HEIGHT - MARGIN));
    }
  }

  return { top, left, width: cardWidth };
}
