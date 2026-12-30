import { useMemo } from "react";
import { laneRoutes, layoutRoadNetwork, roadPath, withFlows, type PairFlow, type RoadNode } from "../../lib/coauthorRoads";
import { DOMAIN_COLORS_VIVID } from "../../lib/ternary";
import type { DomainShares } from "../../types";
import { fmtInt } from "../../lib/format";

const ROAD_GREY = "#a9a8a0";
const LANE_SHARE = 0.6;

/** A collaboration's main domain colour. */
function mainColour(d: DomainShares): string {
  const main = (Object.keys(d) as (keyof DomainShares)[]).reduce((a, b) => (d[b] > d[a] ? b : a));
  return DOMAIN_COLORS_VIVID[main];
}

const LABEL_CLEAR = 9; // px between a partner node's edge and the nearest edge of its count
const CHAR_HALF = 3.4; // half the width of one digit at the count's 11px size
const LABEL_STEP = 13; // px a colliding count moves further along its lane
const LABEL_PAD = 6; // px kept free between two counts (beyond their own widths)
const LABEL_H = 14; // px, a count's line height

type Lane = ReturnType<typeof laneRoutes>[number];

/** Point `dist` px along a polyline, measured from its first point (its last point if it is shorter). */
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

/**
 * Where each lane's paper count goes: just outside the partner's node, along
 * the lane. Counts that would collide (partners sharing a city, or lanes
 * leaving together) step further along their lanes, never past the middle.
 */
function countLabels(lanes: Lane[], active: ReadonlySet<string>, nodes: RoadNode[], text: (lane: Lane) => string) {
  const radius = new Map(nodes.map((n) => [n.id, n.r ?? 4]));
  const placed: { key: string; x: number; y: number; label: string; half: number }[] = [];
  // two counts collide when their boxes (width from the digits, one line high) come closer than LABEL_PAD
  const collides = (x: number, y: number, half: number) =>
    placed.some((p) => Math.abs(p.x - x) < p.half + half + LABEL_PAD && Math.abs(p.y - y) < LABEL_H);
  for (const lane of [...lanes].sort((p, q) => q.width - p.width)) {
    const partner = active.has(lane.a) ? lane.b : lane.a;
    const own = active.has(lane.a) ? lane.a : lane.b;
    const fromPartner = active.has(lane.a) ? [...lane.points].reverse() : lane.points;
    let length = 0;
    for (let i = 1; i < fromPartner.length; i++) length += Math.hypot(fromPartner[i][0] - fromPartner[i - 1][0], fromPartner[i][1] - fromPartner[i - 1][1]);
    const limit = Math.max(0, length - (radius.get(own) ?? 4) - LABEL_CLEAR - CHAR_HALF * text(lane).length);
    const half = CHAR_HALF * text(lane).length; // the label is centred on its point, so keep half its width clear too
    let d = Math.min((radius.get(partner) ?? 4) + LABEL_CLEAR + half, limit);
    let at = pointAlong(fromPartner, d);
    for (let tries = 0; tries < 12 && collides(at[0], at[1], half); tries++) {
      d = Math.min(d + LABEL_STEP, Math.max(limit, length / 2));
      at = pointAlong(fromPartner, d);
    }
    // In a crowded corner the smaller counts give way. The card still lists the largest.
    if (collides(at[0], at[1], half)) continue;
    placed.push({ key: lane.key, x: at[0], y: at[1], label: text(lane), half });
  }
  return placed;
}

/**
 * Co-authorship as a road network under the map's nodes. Pairs heading the
 * same way share roads, and a road widens (softly, by square root) with the papers on it. At
 * rest the roads are grey; with a domain picked they take that domain's
 * colour and are weighed by its papers. Hovering a place pulls its own
 * collaborations out of the network as separate lanes, each in its main
 * domain's colour, with a paper count near the partner end.
 */
export default function CoauthorRoads({
  nodes,
  allPairs,
  pairs,
  activeIds,
  domain,
  maxWidth = 22,
  maxLanes = Infinity,
}: {
  nodes: RoadNode[];
  /** Every pair over all years: the layout is made from these, so roads stay put when a filter changes. */
  allPairs: PairFlow[];
  /** The pairs of the chosen period, which set the widths and counts. */
  pairs: PairFlow[];
  /** The places whose collaborations are pulled out. */
  activeIds: ReadonlySet<string>;
  domain: keyof DomainShares | null;
  /** Width of the busiest road. */
  maxWidth?: number;
  /** At most this many collaborations are pulled out, largest first. */
  maxLanes?: number;
}) {
  const network = useMemo(() => layoutRoadNetwork(nodes, allPairs), [nodes, allPairs]);
  const layout = useMemo(() => withFlows(network, pairs), [network, pairs]);
  const weight = (f: PairFlow) => (domain ? f.domains[domain] : f.papers);

  // papers per road stretch
  const load = new Array<number>(layout.chains.length).fill(0);
  for (const r of layout.routes) for (const c of r.path) load[c < 0 ? ~c : c] += weight(r.pair);
  const maxLoad = Math.max(1, ...load);
  // A soft (square-root) curve, so the busiest roads don't dwarf the rest. Lanes use the same curve at
  // LANE_SHARE of the scale, so a few lanes side by side stay close to their road's width.
  const widthOf = (papers: number) => maxWidth * Math.sqrt(papers / maxLoad);

  const activeRoutes = layout.routes
    .filter((r) => weight(r.pair) > 0 && (activeIds.has(r.pair.a) || activeIds.has(r.pair.b)))
    .sort((p, q) => weight(q.pair) - weight(p.pair))
    .slice(0, maxLanes);
  const active = activeRoutes.length > 0;
  const lanes = active ? laneRoutes(layout, activeRoutes, (p) => Math.max(1.2, LANE_SHARE * widthOf(weight(p)))) : [];

  return (
    <g className="geo-roads" data-active={active ? "" : undefined} aria-hidden="true">
      <g className="geo-roads-base">
        {layout.chains.map((pts, i) =>
          load[i] > 0 ? (
            <path key={i} d={roadPath(pts)} stroke={domain ? DOMAIN_COLORS_VIVID[domain] : ROAD_GREY} strokeWidth={Math.max(1, widthOf(load[i]))} />
          ) : null,
        )}
      </g>
      {active && (
        <g className="geo-roads-lanes">
          {lanes.map((r) => (
            <path key={r.key} d={r.d} stroke={domain ? DOMAIN_COLORS_VIVID[domain] : mainColour(r.domains)} strokeWidth={r.width} />
          ))}
          {countLabels(lanes.filter((l) => Math.round(weight(l)) > 0), activeIds, nodes, (l) => fmtInt(Math.round(weight(l)))).map((l) => (
            <text key={l.key} className="geo-road-count" x={l.x} y={l.y} dy="0.35em">
              {l.label}
            </text>
          ))}
        </g>
      )}
    </g>
  );
}
