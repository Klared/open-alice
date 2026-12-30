import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import CoauthorRoads from "./CoauthorRoads";
import { StudyHoverCard } from "./StudyHoverCard";
import type { PairFlow, RoadNode } from "../../lib/coauthorRoads";
import type { DomainShares } from "../../types";
import { DOMAIN_LABELS } from "../../lib/geoAggregate";
import { fmtInt } from "../../lib/format";
import { studyInstitutionName } from "../../lib/studyInstitutionName";

const NOTHING: ReadonlySet<string> = new Set();
const SAME_SPOT = 2; // map units: universities closer than this cannot be told apart on the overview
const LANES = 12; // drawn at once, and listed on the card, which also has the counts the map has no room for
const CARD_ID = "geo-road-card";

/** Universities that share a spot on the overview share a pointer target; each keeps its own dot and its own lanes. */
function spotsOf(nodes: RoadNode[]) {
  const spots: { x: number; y: number; members: RoadNode[] }[] = [];
  for (const node of nodes) {
    const spot = spots.find((s) => Math.hypot(s.x - node.x, s.y - node.y) < SAME_SPOT);
    if (spot) spot.members.push(node);
    else spots.push({ x: node.x, y: node.y, members: [node] });
  }
  return spots;
}

/** The overview's roads, which run between universities, and a dot on each to pull its collaborations out. */
export default function UniversityRoads({ nodes, allPairs, pairs, domain, onChoose }: {
  nodes: RoadNode[];
  allPairs: PairFlow[];
  pairs: PairFlow[];
  domain: keyof DomainShares | null;
  onChoose: (university: string) => void;
}) {
  const [focused, setFocused] = useState<{ key: string; dot: SVGGElement } | null>(null);
  const focus = focused?.key ?? null;
  const spots = useMemo(() => spotsOf(nodes), [nodes]);
  const spot = focus && spots.find((s) => s.members[0].id === focus);
  const activeIds = useMemo(() => (spot ? new Set(spot.members.map((m) => m.id)) : NOTHING), [spot]);
  const papers = (p: PairFlow) => Math.round(domain ? p.domains[domain] : p.papers);
  const top = pairs
    .filter((p) => papers(p) > 0 && (activeIds.has(p.a) || activeIds.has(p.b)))
    .sort((p, q) => papers(q) - papers(p));

  return (
    <>
      <CoauthorRoads nodes={nodes} allPairs={allPairs} pairs={pairs} activeIds={activeIds} domain={domain} maxWidth={14} maxLanes={LANES} />
      <g className="geo-road-stops">
        {spots.map((s) => {
          const key = s.members[0].id;
          const names = s.members.map((m) => studyInstitutionName(m.id)).join(", ");
          return (
            <g
              key={key}
              className="geo-road-stop"
              data-active={focus === key || undefined}
              tabIndex={0}
              role="button"
              aria-label={`${names}. Show shared papers, or press Enter to open the country`}
              aria-describedby={focus === key ? CARD_ID : undefined}
              onMouseEnter={(e) => setFocused({ key, dot: e.currentTarget })}
              onMouseLeave={() => setFocused(null)}
              onFocus={(e) => setFocused({ key, dot: e.currentTarget })}
              onBlur={() => setFocused(null)}
              onClick={() => onChoose(key)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && focus) {
                  e.stopPropagation();
                  setFocused(null);
                } else if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onChoose(key);
                }
              }}
            >
              <circle className="hit" cx={s.x} cy={s.y} r={8} />
              {s.members.map((m) => (
                <circle key={m.id} className="dot" cx={m.x} cy={m.y} r={2.8} />
              ))}
            </g>
          );
        })}
      </g>
      {spot && createPortal(
        <StudyHoverCard key={focus} id={CARD_ID} anchor={focused!.dot} preferred="left">
          <div className="title">{spot.members.map((m) => studyInstitutionName(m.id)).join(" · ")}</div>
          <div className="row">
            <span>{domain ? `Shared papers, ${DOMAIN_LABELS[domain].toLowerCase()} part` : "Shared papers"}</span>
          </div>
          {top.slice(0, LANES).map((p) => {
            const [own, partner] = activeIds.has(p.a) ? [p.a, p.b] : [p.b, p.a];
            return (
              <div className="row" key={p.a + p.b}>
                <span>{spot.members.length > 1 ? `${studyInstitutionName(own)} – ` : ""}{studyInstitutionName(partner)}</span>
                <b>{fmtInt(papers(p))}</b>
              </div>
            );
          })}
          {top.length === 0 && <div className="row"><span>None in this period</span></div>}
          <div className="geo-caveat">
            {top.length > LANES ? `The ${LANES} largest, which are drawn; ${top.length - LANES} more pairs are not. ` : ""}
            Each paper counts once per pair of universities. Researchers are placed at their present university.
          </div>
        </StudyHoverCard>,
        document.body,
      )}
    </>
  );
}
