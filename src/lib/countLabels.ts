import type { Rect } from "./cardPlacement";
import type { Route, RoadNode } from "./coauthorRoads";

export interface CountLabel {
  key: string;
  x: number;
  y: number;
  label: string;
}

type Lane = Route & { width: number };

const CHAR_HALF = 3.5; // half the width of one digit at the count's 11px size
const LINE_HALF = 7; // half a count's line height
const PAD = 4; // kept free between a count and whatever is next to it
const CLEAR = 9; // from a dot's edge to the count's, along the lane
const STEP = 4; // how far a blocked count moves along its lane at a time

/** Point `dist` along a polyline, measured from its first point (its last point if it is shorter). */
function pointAlong(pts: [number, number][], dist: number): [number, number] {
  let left = dist;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (seg >= left) {
      const t = left / (seg || 1);
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    }
    left -= seg;
  }
  return pts[pts.length - 1];
}

const meets = (a: Rect, b: Rect) => a.left < b.right + PAD && a.right > b.left - PAD && a.top < b.bottom + PAD && a.bottom > b.top - PAD;

/**
 * Where each lane's paper count goes: on the lane, just outside the partner's
 * dot. The widest lane chooses first. A count that would meet a dot, a logo or
 * another count steps along its own lane, up to the middle; without a free
 * place it is left out. So are the counts of lanes that end on the same dot,
 * as nothing would tell whose is whose. The hover card lists every pair.
 */
export function countLabels(lanes: Lane[], active: ReadonlySet<string>, nodes: RoadNode[], text: (lane: Lane) => string, blocked: Rect[] = []): CountLabel[] {
  const at = new Map(nodes.map((n) => [n.id, n]));
  const radius = (n: RoadNode) => n.r ?? 4;
  const taken: Rect[] = [
    ...blocked,
    ...nodes.map((n) => ({ left: n.x - radius(n), right: n.x + radius(n), top: n.y - radius(n), bottom: n.y + radius(n) })),
  ];
  const partnerOf = (lane: Lane) => (active.has(lane.a) ? lane.b : lane.a);
  const sameDot = (p: string, q: string) => {
    const [a, b] = [at.get(p), at.get(q)];
    return p === q || (!!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) < radius(a) + radius(b));
  };
  const out: CountLabel[] = [];
  for (const lane of [...lanes].sort((p, q) => q.width - p.width || (p.key < q.key ? -1 : 1))) {
    const partner = partnerOf(lane);
    if (lanes.some((other) => other !== lane && sameDot(partnerOf(other), partner))) continue;
    const points = active.has(lane.a) ? [...lane.points].reverse() : lane.points;
    let length = 0;
    for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    const label = text(lane);
    const half = CHAR_HALF * label.length;
    const node = at.get(partner);
    for (let d = Math.min((node ? radius(node) : 4) + CLEAR, length / 2); d <= length / 2; d += STEP) {
      const [x, y] = pointAlong(points, d);
      const box = { left: x - half, right: x + half, top: y - LINE_HALF, bottom: y + LINE_HALF };
      if (taken.some((t) => meets(box, t))) continue;
      taken.push(box);
      out.push({ key: lane.key, x, y, label });
      break;
    }
  }
  return out;
}
