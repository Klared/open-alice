export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface CardPlacementInput {
  /** The point the card belongs to (the pointer, or the pinned node), in viewport pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  /** Surfaces the card should not cover, such as the scope panel. */
  obstacles: Rect[];
}

const MARGIN = 8;
const GAP = 16;

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Where a person card goes: beside its point, on the right when it fits,
 * otherwise on the left, and on whichever side covers the obstacles least.
 * `covers` says whether it still overlaps one (then the caller softens it).
 */
export function placeCard({ x, y, width, height, viewportWidth, viewportHeight, obstacles }: CardPlacementInput): {
  x: number;
  y: number;
  covers: boolean;
} {
  const clampX = (v: number) => Math.max(MARGIN, Math.min(viewportWidth - MARGIN - width, v));
  const top = Math.max(MARGIN, Math.min(viewportHeight - MARGIN - height, y + GAP));
  const right = x + GAP;
  const left = x - GAP - width;
  // Right first when it fits on screen, then left, then just clear of each obstacle.
  const candidates = (right + width <= viewportWidth - MARGIN ? [right, left] : [left, right])
    .concat(obstacles.map((o) => o.left - GAP - width))
    .map(clampX);
  const cost = (cx: number) => {
    const card = { left: cx, top, right: cx + width, bottom: top + height };
    return obstacles.reduce((sum, o) => sum + overlapArea(card, o), 0);
  };
  let best = candidates[0];
  let bestCost = cost(best);
  for (const c of candidates.slice(1)) {
    if (bestCost === 0) break;
    const k = cost(c);
    if (k < bestCost) {
      best = c;
      bestCost = k;
    }
  }
  return { x: best, y: top, covers: bestCost > 0 };
}

export interface Obstacle extends Rect {
  /** What covering all of it costs; touching it at all costs a third of that. */
  weight: number;
}

export type CardSide = "left" | "right" | "top" | "bottom";

const CLEARANCE = 10; // between a card and what it keeps clear of
const TRAVEL_COST = 0.2; // per pixel between the card and its anchor
const DETACHED_COST = 10; // for a place with no arrow to the anchor

/**
 * Where the card of something on a map goes: the place that covers the least,
 * and of equals the one nearest its anchor. Tried are the four sides of the
 * anchor (the preferred one first) and every corner that the obstacles leave.
 * The same input always gives the same place. `side` is null when the card
 * does not end up against its anchor, so that no arrow points at nothing.
 */
export function placeMapCard({ anchor, preferred, width, height, viewportWidth, viewportHeight, obstacles, points = [] }: {
  anchor: Rect;
  preferred: CardSide;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  obstacles: Obstacle[];
  /** Places on lines that should stay in sight, each with the cost of covering it. */
  points?: { x: number; y: number; weight: number }[];
}): { x: number; y: number; side: CardSide | null } {
  const maxX = Math.max(CLEARANCE, viewportWidth - CLEARANCE - width);
  const maxY = Math.max(CLEARANCE, viewportHeight - CLEARANCE - height);
  const clampX = (v: number) => Math.max(CLEARANCE, Math.min(maxX, v));
  const clampY = (v: number) => Math.max(CLEARANCE, Math.min(maxY, v));
  const midX = (anchor.left + anchor.right - width) / 2;
  const midY = (anchor.top + anchor.bottom - height) / 2;
  const sides: Record<CardSide, { x: number; y: number }> = {
    right: { x: anchor.right + GAP, y: clampY(midY) },
    left: { x: anchor.left - GAP - width, y: clampY(midY) },
    top: { x: clampX(midX), y: anchor.top - GAP - height },
    bottom: { x: clampX(midX), y: anchor.bottom + GAP },
  };

  let best: { x: number; y: number; side: CardSide | null } = { x: clampX(midX), y: clampY(midY), side: null };
  let bestCost = Infinity;
  const consider = (x: number, y: number, side: CardSide | null) => {
    const card = { left: x, top: y, right: x + width, bottom: y + height };
    const dx = Math.max(anchor.left - card.right, card.left - anchor.right, 0);
    const dy = Math.max(anchor.top - card.bottom, card.top - anchor.bottom, 0);
    let cost = TRAVEL_COST * Math.hypot(dx, dy) + (side ? 0 : DETACHED_COST);
    for (const o of obstacles) {
      const covered = overlapArea(card, o);
      if (covered > 0) cost += o.weight * (1 / 3 + (2 / 3) * (covered / Math.max(1, (o.right - o.left) * (o.bottom - o.top))));
      if (cost >= bestCost) return;
    }
    for (const p of points) if (p.x > card.left && p.x < card.right && p.y > card.top && p.y < card.bottom) cost += p.weight;
    if (cost < bestCost) {
      bestCost = cost;
      best = { x, y, side };
    }
  };

  const order: CardSide[] = [preferred, ...(["right", "left", "top", "bottom"] as const).filter((s) => s !== preferred)];
  for (const side of order) {
    const { x, y } = sides[side];
    if (x >= CLEARANCE && x <= maxX && y >= CLEARANCE && y <= maxY) consider(x, y, side);
  }
  const edges = [anchor, ...obstacles];
  const xs = new Set([CLEARANCE, maxX, clampX(midX), ...edges.flatMap((o) => [clampX(o.right + CLEARANCE), clampX(o.left - CLEARANCE - width)])]);
  const ys = new Set([CLEARANCE, maxY, clampY(midY), ...edges.flatMap((o) => [clampY(o.bottom + CLEARANCE), clampY(o.top - CLEARANCE - height)])]);
  for (const x of xs) for (const y of ys) consider(x, y, null);
  return best;
}
