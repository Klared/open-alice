import { useMemo } from "react";
import { laneRoutes, roadNetwork, roadPath, withFlows, type PairFlow, type RoadNode } from "../../lib/coauthorRoads";
import { DOMAIN_COLORS_VIVID } from "../../lib/ternary";
import { countLabels } from "../../lib/countLabels";
import type { Rect } from "../../lib/cardPlacement";
import type { DomainShares } from "../../types";
import { fmtInt } from "../../lib/format";

const ROAD_GREY = "#a9a8a0";
const LANE_SHARE = 0.6;

/** A collaboration's main domain colour. */
function mainColour(d: DomainShares): string {
  const main = (Object.keys(d) as (keyof DomainShares)[]).reduce((a, b) => (d[b] > d[a] ? b : a));
  return DOMAIN_COLORS_VIVID[main];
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
  blocked,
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
  /** What else is drawn on the map (the logos), for the counts to keep clear of. */
  blocked?: Rect[];
}) {
  const network = useMemo(() => roadNetwork(nodes, allPairs), [nodes, allPairs]);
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
          {countLabels(lanes.filter((l) => Math.round(weight(l)) > 0), activeIds, nodes, (l) => fmtInt(Math.round(weight(l))), blocked).map((l) => (
            <text key={l.key} className="geo-road-count" x={l.x} y={l.y} dy="0.35em">
              {l.label}
            </text>
          ))}
        </g>
      )}
    </g>
  );
}
