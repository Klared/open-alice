import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { geoMercator, geoPath as d3GeoPath, geoCentroid } from "d3-geo";
import { scaleSqrt, scalePow } from "d3-scale";
import { mean, sum } from "d3-array";
import { pie as d3Pie, arc as d3Arc } from "d3-shape";
import { useAppState } from "../../state/AppState";
import CountryLogos, { logoBoxes } from "./CountryLogos";
import UniversityHeatmap from "./UniversityHeatmap";
import CoauthorRoads from "./CoauthorRoads";
import UniversityRoads from "./UniversityRoads";
import { loadCoauthorLinks, samePointPairs, windowedPairs, type CoauthorLinks, type RoadNode } from "../../lib/coauthorRoads";
import { heatReference, overviewShift, projectInstitutions } from "./universityHeat";
import { StudyHoverCard } from "./StudyHoverCard";
import { studyInstitutionName } from "../../lib/studyInstitutionName";
import { compositionFit, compositionFor } from "./countryCompositions";
import type { DomainShares, GeoSizeMetric, Person, PaperCounts, TimeWindow } from "../../types";
import { COUNTRY_LABELS, COUNTRY_ORDER, universityCountryMap } from "../../lib/institutions";
import { UNI_GEO } from "../../lib/uniGeo";
import { personPaperCountForWindow } from "../../lib/people";
import { CITY_COUNTRY, CITY_FAN, CITY_UNIS } from "../../lib/cityGeo";
import ScopeLabel from "../Colophon/ScopeLabel";
import { SHARD_LABELS, type FieldTotals, type PlaceCounts } from "../../lib/shards";
import { DOMAIN_LABELS, DOMAIN_ORDER, DOMAIN_SHADES, aggregateGeo, aggregateOfTotals, type GeoAggregate } from "../../lib/geoAggregate";
import { DOMAIN_COLORS_VIVID } from "../../lib/ternary";
import nordicsGeoRaw from "../../data/nordicsGeo.json";
import { fmtInt } from "../../lib/format";
import { AnimatedNumber } from "../AnimatedNumber";
import { useScopeHover } from "../../state/scopeHoverContext";
import { PanelHeaderSlot } from "../ScopePanel/PanelSlot";
import { panelReserve } from "../ScopePanel/layout";
import "./GeoView.css";

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  let r: number, g: number, b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  const toHex = (v: number) =>
    Math.round(v * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Rank-fades a domain colour toward paler/lighter as `rank` (0 = top) grows,
 * a very slight secondary cue alongside size: rank 0 stays the full vivid
 * colour, the last-ranked node reads slightly desaturated and brighter.
 * Deliberately subtle — capped at a 30% saturation cut / 18% lightness lift. */
function rankFadeColor(hex: string, rank: number, total: number): string {
  if (total <= 1) return hex;
  const t = Math.min(1, Math.max(0, rank / (total - 1)));
  const [h, s, l] = hexToHsl(hex);
  const newS = s * (1 - t * 0.3);
  const newL = l + (1 - l) * t * 0.18;
  return hslToHex(h, newS, newL);
}

// Real Nordic country outlines (Natural Earth 1:50m, simplified), ported
// verbatim from SPRINT 13's NORDICS_GEO. One GeoJSON Polygon/MultiPolygon per
// country code.
type GeoGeometry = { type: string; coordinates: unknown };
const NORDICS_GEO = nordicsGeoRaw as Record<string, GeoGeometry>;

// Finer coastlines (Natural Earth 10m, ~430 KB) used only for the drilled-into country's outline. The Nordics-wide
// view keeps the light outlines above — it draws every country at once — and the projection is always fitted to
// them, so node positions don't depend on which set is loaded.
let hiGeoCache: Record<string, GeoGeometry> | null = null;
function loadHiGeo(): Promise<Record<string, GeoGeometry>> {
  return import("../../data/nordicsGeoHi.json").then((m) => (hiGeoCache = m.default as Record<string, GeoGeometry>));
}

const VIEW_W = 1000;
const VIEW_H = 700;
const MARGIN_X = 90;
const MARGIN_Y = 60;
// Zooming between the Nordics and a country: how long the whole choreography takes. It is handed to the
// stylesheet as --geo-ms, so GeoView.css follows it.
const GEO_ZOOM_MS = 1200;
type Outlines = Record<string, string | undefined>;
const outlineCache = new Map<string, Outlines>();

/** A Mercator fit as plain numbers: screen = translate + scale * unitProjection(point). */
interface ViewXform {
  k: number;
  tx: number;
  ty: number;
}
interface SceneSnapshot {
  key: string;
  scene: ReactNode;
  view: ViewXform;
}

const pie = d3Pie<number>().sort(null);

interface GeoViewProps {
  people: Person[];
  paperCounts: PaperCounts | null;
  /** Everyone and the full-period counts: the yardstick for the heat of a shorter time window. */
  allPeople: Person[];
  allPaperCounts: PaperCounts | null;
  /** Set for a field that has only totals: the map is drawn from these instead of from people. */
  totals: FieldTotals | null;
}

/**
 * What each university weighs on the heat map: the panel metric (within `domain` when one is picked, as the
 * panel's domain line counts it) and the domain mix that colours its contours.
 */
function institutionWeights(
  people: Person[],
  countries: Map<string, string>,
  paperCounts: PaperCounts | null,
  window: TimeWindow,
  metric: GeoSizeMetric,
  domain: keyof DomainShares | null,
) {
  const slicesKey = metric === "citations" ? "citationSlices" : metric === "people" ? "peopleSlices" : "slices";
  const groups = new Map<string, Person[]>();
  people.forEach((p) => {
    if (!countries.has(p.university)) return;
    if (!groups.has(p.university)) groups.set(p.university, []);
    groups.get(p.university)!.push(p);
  });
  return [...groups].map(([name, members]) => {
    // aggregateGeo sums whole careers when a distinct count is missing, which would oversize a window: there a
    // university absent from the window's counts has no papers, and without any counts the years are summed.
    let papers = paperCounts?.by_institution?.[name];
    let slices = paperCounts?.domain_by_institution?.[name];
    if (window !== "all") {
      papers ??= paperCounts ? 0 : sum(members, (p) => personPaperCountForWindow(p, window) ?? 0);
      if (paperCounts) slices ??= { computing: 0, communication: 0, sensing: 0 };
    }
    const agg = aggregateGeo(members, papers, slices, window);
    if (domain) return { name, value: agg[slicesKey][domain], mix: { [domain]: agg[slicesKey][domain] } };
    const mix: Record<string, number> = { ...agg[slicesKey] };
    const unknown = agg[metric] - DOMAIN_ORDER.reduce((s, k) => s + mix[k], 0);
    if (unknown > 0.001) mix.unknown = unknown;
    return { name, value: agg[metric], mix };
  });
}

/** The same for a field that has only totals; without subfields there is no mix. */
function weightsOfTotals(people: PlaceCounts, papers: PlaceCounts, metric: GeoSizeMetric) {
  return Object.keys(people.by_institution).map((name) => ({
    name,
    value: (metric === "papers" ? papers : people).by_institution[name] ?? 0,
  }));
}

const scopeCount = (counts: PlaceCounts, country: string | null) => (country ? (counts.by_country[country] ?? 0) : counts.total);

/** What a reader has to know about subfield numbers: they overlap, and some are likely too low. */
function nicheNote({ niches, niche }: FieldTotals): string | undefined {
  if (!niches.length) return undefined;
  const test = niches.find((n) => n.id === niche)?.test;
  if (!test) return "Provisional. A paper can be in several subfields, or in none.";
  const found = `Provisional. The rule found ${test.both} of ${test.tagged} test papers of this subfield`;
  return test.both * 2 < test.tagged ? `${found}, so the count is likely too low.` : `${found}.`;
}

const ROADS_NOTE = "Roads join universities that share papers, wider for more. Point at a dot for its counts.";
const NO_ROADS_NOTE = "No collaboration roads: this field has no counts of papers shared between universities yet.";

interface HoverCard {
  x: number;
  y: number;
  title: string;
  agg: GeoAggregate;
  /** set for a hovered logo: the card attaches to this element instead of following the mouse */
  anchor?: SVGGraphicsElement;
  preferred?: "left" | "right";
}

interface UniNode {
  name: string;
  agg: GeoAggregate;
  r: number;
  tx: number;
  ty: number;
}

interface CityGroup {
  city: string;
  x: number;
  y: number;
  r: number;
  members: UniNode[];
}

// Near-white "faded out" fill for a domain segment's non-hovered siblings in the
// aid panel — close to --paper-deep so it reads as receding into the page
// rather than just dimming.
const PANEL_DIM_FILL = "#e6e5de";

// A map university's resting glyph colour — plain grey, matching
// PieGlyph's own zero-data fallback (.geo-pie-fallback) — until a domain
// section is hovered in the aid panel, when it takes that domain's colour.
const GEO_UNI_GRAY = "#5f5f58";

/** Reads whichever magnitude the Geo config's "size by" option currently
 * picks (Papers/Authors/Citations) off a node's aggregate — the single
 * accessor every radius scale below sizes its nodes from, so switching the
 * config restyles the whole map instead of one level of it. */
function sizeMetricValue(agg: GeoAggregate, metric: GeoSizeMetric): number {
  switch (metric) {
    case "people":
      return agg.people;
    case "citations":
      return agg.citations;
    default:
      return agg.papers;
  }
}

/** One map node's glyph: a domain-share pie (computing/communication/sensing)
 * in `colors` — the map's own achromatic GEO_SHADES by default (deliberately
 * quiet, see DOMAIN_SHADES's own comment) — or a flat grey circle when none of
 * its members have domain shares yet. */
function PieGlyph({
  r,
  agg,
  colors = DOMAIN_SHADES,
}: {
  r: number;
  agg: GeoAggregate;
  colors?: Record<keyof DomainShares, string>;
}) {
  const total = DOMAIN_ORDER.reduce((s, k) => s + agg.slices[k], 0);
  if (total <= 0) return <circle r={r} className="geo-pie-fallback" />;
  const arcGen = d3Arc<{ value: number }>().innerRadius(0).outerRadius(r);
  const arcs = pie(DOMAIN_ORDER.map((k) => agg.slices[k]));
  return (
    <>
      {arcs.map((a, i) => {
        const k = DOMAIN_ORDER[i];
        return <path key={k} d={arcGen(a) ?? undefined} style={{ fill: colors[k] }} />;
      })}
    </>
  );
}

interface Segment<Id extends string> {
  id: Id;
  label: string;
  colour: string;
  value: number;
}

/**
 * The scope's domain mix at the top of the scope panel: one line naming what
 * the places are compared by and its total, and a line split by domain.
 * Pointing at a segment brings out that domain's colour on the map; clicking
 * redraws the heat from the amounts in that domain, the segment grows to the whole line, and the panel
 * ranks the places by it. Clicking the full line goes back to all domains.
 * `total` is its own number: the subfields of Photonics and Nanofabrication overlap and leave papers out.
 */
function DomainLine<Id extends string>({
  segments,
  allLabel,
  total,
  metric,
  selected,
  onSelect,
  colour,
  note,
}: {
  segments: Segment<Id>[];
  allLabel: string;
  total: number;
  metric: GeoSizeMetric;
  selected: Id | null;
  onSelect: (id: Id | null) => void;
  /** Of the whole line when there is nothing to split it by. */
  colour?: string;
  note?: string;
}) {
  // Pointing at a segment only dims the others here: redrawing the map on every pointer move made it stutter.
  const [highlight, onHighlight] = useState<Id | null>(null);
  // Until the bar is first pointed at, and again after coming back up, its segments lift in turn to show they can be picked.
  const [explored, setExplored] = useState(selected != null);
  const [lastSelected, setLastSelected] = useState(selected);
  if (lastSelected !== selected) {
    setLastSelected(selected);
    setExplored(selected != null);
  }
  const picked = segments.find((s) => s.id === selected);
  const sumOfParts = sum(segments, (s) => s.value);
  // A picked domain takes the whole line, even if its value here is zero, so it can always be cleared.
  // Shares sum to 1: flex-grow totals below 1 would leave part of the line empty.
  const widthOf = (s: Segment<Id>) => (selected ? Number(selected === s.id) : sumOfParts > 0 ? s.value / sumOfParts : 0);
  const shown = segments.filter((s) => widthOf(s) > 0);
  return (
    <div className="geo-domain-mix">
      <div className="geo-domain-mix-line">
        <ScopeLabel label={picked?.label ?? allLabel} />
        <span>
          <AnimatedNumber value={picked?.value ?? total} /> {metric}
        </span>
      </div>
      <div
        className="geo-domain-segments"
        role="group"
        aria-label="Compare by domain"
        data-empty={shown.length === 0 || undefined}
        style={{ "--whole": colour } as CSSProperties}
        data-explored={explored || undefined}
        onMouseLeave={() => onHighlight(null)}
      >
        {segments.map((s, i) => (
          <button
            key={s.id}
            type="button"
            className="geo-domain-segment"
            data-domain={s.id}
            data-start={shown[0] === s || undefined}
            data-end={shown[shown.length - 1] === s || undefined}
            aria-label={s.label}
            aria-pressed={selected === s.id}
            inert={widthOf(s) === 0}
            style={{ flexGrow: widthOf(s), "--wave-index": i } as CSSProperties}
            // Move, not enter: segments resizing under a resting pointer must not count as pointing.
            onMouseMove={() => {
              setExplored(true);
              onHighlight(s.id);
            }}
            onFocus={(e) => {
              if (!e.currentTarget.matches(":focus-visible")) return;
              setExplored(true);
              onHighlight(s.id);
            }}
            onBlur={() => onHighlight(null)}
            onClick={() => {
              onHighlight(null);
              onSelect(selected === s.id ? null : s.id);
            }}
          >
            <span style={{ background: highlight == null || highlight === s.id ? s.colour : PANEL_DIM_FILL }} />
          </button>
        ))}
      </div>
      {note && <p className="geo-domain-note">{note}</p>}
    </div>
  );
}

/** A resting grey circle that crossfades to `PieGlyph`'s domain-mix pie when
 * `showPie` is true — both stay mounted at once (opacity-only crossfade). */
function GeoGlyph({
  r,
  displayR,
  agg,
  showPie,
  circleFill,
}: {
  r: number;
  displayR: number;
  agg: GeoAggregate;
  showPie: boolean;
  circleFill: string;
}) {
  return (
    <>
      <circle className="geo-domain-circle" r={displayR} style={{ fill: circleFill, opacity: showPie ? 0 : 1 }} />
      <g className="geo-uni-pie-fade" style={{ opacity: showPie ? 1 : 0 }}>
        <PieGlyph r={r} agg={agg} />
      </g>
    </>
  );
}

/**
 * A city node: every member university's pie sits permanently at its own
 * fanned-out spot (CITY_FAN's angle × the radial spacing computed in
 * cityNodes below, sized off each member's own radius so neighbours never
 * touch) — no hover-triggered reveal. Multi-university cities keep a small
 * anchor dot plus dotted leader lines back to it for spatial context;
 * single-university cities have nothing to fan out (tx/ty are 0) so the pie
 * just sits at the city's own point.
 */
function CityNode({
  city,
  hoveredName,
  onHoverMember,
  onLeaveMember,
  onClickMember,
  hoveredDomain,
  domainScale,
  domainRank,
  labelsOnly,
  split,
}: {
  city: CityGroup;
  // The one university currently under the mouse (drives the floating
  // tooltip up in GeoView) — that glyph alone crossfades to its domain-mix
  // pie; every other glyph stays a plain circle.
  hoveredName: string | null;
  onHoverMember: (e: React.MouseEvent, node: UniNode) => void;
  onLeaveMember: () => void;
  onClickMember: (name: string) => void;
  // While a domain section is hovered in the aid panel, every university's
  // resting circle recolours to that domain's own colour and resizes off
  // `domainScale` (that university's magnitude in just this domain) instead
  // of its usual fixed size.
  hoveredDomain: keyof DomainShares | null;
  domainScale: ((value: number) => number) | null;
  // Rank of each university's own value in the hovered domain (0 = biggest)
  // — fades the resting colour slightly paler/brighter further down the
  // ranking, alongside the size difference above.
  domainRank: { rankOf: Map<string, number>; total: number };
  // Labels are drawn in a separate pass above every glyph, so a later
  // bubble never paints over an earlier label.
  labelsOnly?: boolean;
  // Offset from this city to the centre of its country, where the city splits from. The
  // zoom transition slides the city out of (or back into) that point.
  split?: [number, number];
}) {
  const n = city.members.length;
  const radiusOf = (m: (typeof city.members)[number]) =>
    hoveredDomain && domainScale ? domainScale(m.agg.slices[hoveredDomain]) : m.r;

  if (labelsOnly) {
    return (
      <g className="geo-city" transform={`translate(${city.x},${city.y})`}>
        {city.members.map((m) => {
          const displayR = radiusOf(m);
          return (
            displayR > 8 && (
              <g key={m.name} transform={`translate(${m.tx},${m.ty})`}>
                <text className="inst-label" y={displayR + 12}>
                  {m.name.length > 24 ? m.name.slice(0, 22) + "…" : m.name}
                </text>
              </g>
            )
          );
        })}
      </g>
    );
  }

  return (
    <g className="geo-city" transform={`translate(${city.x},${city.y})`}>
      <g className="geo-split" style={split ? ({ "--dx": `${split[0]}px`, "--dy": `${split[1]}px` } as CSSProperties) : undefined}>
      {n > 1 && (
        <>
          <g className="geo-leaders">
            {city.members.map((m) => (
              <line key={m.name} className="geo-leader" x1={0} y1={0} x2={m.tx} y2={m.ty} />
            ))}
          </g>
          <circle className="geo-core" r={4.5} />
        </>
      )}
      {city.members.map((m) => {
        const showPie = hoveredName === m.name;
        const displayR = hoveredDomain && domainScale ? domainScale(m.agg.slices[hoveredDomain]) : m.r;
        const circleFill = hoveredDomain
          ? rankFadeColor(DOMAIN_COLORS_VIVID[hoveredDomain], domainRank.rankOf.get(m.name) ?? 0, domainRank.total)
          : GEO_UNI_GRAY;
        return (
          <g
            key={m.name}
            className="geo-uni"
            transform={`translate(${m.tx},${m.ty})`}
            onMouseEnter={(e) => onHoverMember(e, m)}
            onMouseLeave={onLeaveMember}
            onClick={(e) => {
              e.stopPropagation();
              onClickMember(m.name);
            }}
          >
            <GeoGlyph r={m.r} displayR={displayR} agg={m.agg} showPie={showPie} circleFill={circleFill} />
          </g>
        );
      })}
      </g>
    </g>
  );
}

export default function GeoView({ people, paperCounts, allPeople, allPaperCounts, totals }: GeoViewProps) {
  const { state, dispatch } = useAppState();
  // Nodes are sized by whatever the scope panel ranks by, so the map and the list agree.
  const geoSizeMetric: GeoSizeMetric =
    state.placeSort === "name" || (totals && state.placeSort === "citations") ? "people" : state.placeSort;
  const [hover, setHover] = useState<HoverCard | null>(null);
  // A picked domain holds the map in that domain's sizing until it is cleared.
  const selectedDomain = state.subfield;
  const countryScope = state.scope.startsWith("country:") ? state.scope.slice(8) : null;

  // A country or university hovered on the map lights its row in the scope panel. Not the reverse: rows passing
  // under the pointer must not redraw the map.
  const { setHover: setInspected } = useScopeHover();
  const hoverTitle = hover?.title ?? null;
  useEffect(() => {
    if (hoverTitle == null) {
      setInspected(null, "view");
      return;
    }
    const cc = COUNTRY_ORDER.find((c) => (COUNTRY_LABELS[c] ?? c) === hoverTitle);
    setInspected(cc ? "country:" + cc : hoverTitle, "view");
  }, [hoverTitle, setInspected]);

  const uniCountry = useMemo(() => totals?.countries ?? universityCountryMap(people), [totals, people]);

  // Real d3-geo Mercator projection, refit to whichever geometry is on
  // screen — the whole Nordics GeometryCollection, or just the drilled-into
  // country — mirroring SPRINT 13's renderGeo (it recomputes the projection
  // per level rather than panning/zooming a fixed one).
  const [hiGeo, setHiGeo] = useState<Record<string, GeoGeometry> | null>(hiGeoCache);
  useEffect(() => {
    // the detailed maps are used on the Nordics view too, so load them as soon as the view opens
    if (hiGeo) return;
    let alive = true;
    loadHiGeo().then((g) => alive && setHiGeo(g));
    return () => {
      alive = false;
    };
  }, [hiGeo]);

  const projection = useMemo(() => {
    const geom = countryScope
      ? NORDICS_GEO[countryScope]
      : { type: "GeometryCollection", geometries: Object.values(NORDICS_GEO) };
    const composition = compositionFor(countryScope);
    if (composition) {
      // Fit the country exactly as its logo composition does, then scale and shift that whole
      // layout into this scene: the hand-placed logos and leader lines then land where they should.
      const base = geoMercator().fitExtent(composition.extent, geom as never);
      if (composition.alignNorth) {
        const top = d3GeoPath(base).bounds(geom as never)[0][1];
        const [x, y] = base.translate();
        base.translate([x, y - top]);
      }
      const { s, tx, ty } = compositionFit(composition, VIEW_W, VIEW_H);
      const [x, y] = base.translate();
      return base.scale(base.scale() * s).translate([tx + s * x, ty + s * y]);
    }
    return geoMercator().fitExtent(
      [
        [MARGIN_X, MARGIN_Y],
        [VIEW_W - MARGIN_X, VIEW_H - MARGIN_Y],
      ],
      geom as never,
    );
  }, [countryScope]);

  // one decimal is plenty at this scale and keeps the detailed outlines light
  const path = useMemo(() => d3GeoPath(projection).digits(1), [projection]);
  // Outlines come from the detailed maps once they are in (the coarse ones until then). The path strings
  // are worked out once per fit, not on every render, since the detailed shapes are large.
  const outlinePaths = useMemo(() => {
    // Kept per map: the fit depends on the scope alone, and redrawing them would stall the start of every zoom.
    const key = `${countryScope ?? "all"}:${hiGeo ? "detailed" : "coarse"}`;
    const known = outlineCache.get(key);
    if (known) return known;
    const ccs = countryScope ? [countryScope] : COUNTRY_ORDER;
    const outlines: Outlines = Object.fromEntries(ccs.map((cc) => [cc, path((hiGeo?.[cc] ?? NORDICS_GEO[cc]) as never) ?? undefined]));
    outlineCache.set(key, outlines);
    return outlines;
  }, [path, hiGeo, countryScope]);
  const countryCentre = useMemo(
    () => (countryScope ? projection(geoCentroid(NORDICS_GEO[countryScope] as never)) : null),
    [countryScope, projection],
  );

  const countryNodes = useMemo(() => {
    if (totals) {
      return COUNTRY_ORDER.map((cc) => ({
        cc,
        agg: aggregateOfTotals(totals.people.by_country[cc] ?? 0, totals.papers.by_country[cc] ?? 0),
      }));
    }
    const byCountry = new Map<string, Person[]>();
    people.forEach((p) => {
      const cc = uniCountry.get(p.university);
      if (!cc) return;
      if (!byCountry.has(cc)) byCountry.set(cc, []);
      byCountry.get(cc)!.push(p);
    });
    const withAgg = COUNTRY_ORDER.map((cc) => ({
      cc,
      agg: aggregateGeo(
        byCountry.get(cc) ?? [],
        paperCounts?.by_country?.[cc],
        paperCounts?.domain_by_country?.[cc],
        state.timeWindow,
      ),
    }));
    return withAgg;
  }, [totals, people, paperCounts, uniCountry, state.timeWindow]);

  // Every university with its own aggregate: the Nordics heat surface and a country's logos are drawn from these.
  const uniAggs = useMemo(() => {
    if (totals) {
      return Object.entries(totals.people.by_institution).map(([name, n]) => ({
        name,
        agg: aggregateOfTotals(n, totals.papers.by_institution[name] ?? 0),
      }));
    }
    const byUni = new Map<string, Person[]>();
    people.forEach((p) => {
      if (!uniCountry.has(p.university)) return;
      if (!byUni.has(p.university)) byUni.set(p.university, []);
      byUni.get(p.university)!.push(p);
    });
    return [...byUni.entries()].map(([name, members]) => ({
      name,
      agg: aggregateGeo(members, paperCounts?.by_institution?.[name], paperCounts?.domain_by_institution?.[name], state.timeWindow),
    }));
  }, [totals, people, uniCountry, paperCounts, state.timeWindow]);

  const heatNodes = useMemo(() => {
    if (countryScope) return [];
    const values = totals
      ? weightsOfTotals(totals.people, totals.papers, geoSizeMetric)
      : institutionWeights(people, uniCountry, paperCounts, state.timeWindow, geoSizeMetric, state.subfield);
    return projectInstitutions(values, uniCountry, projection);
  }, [countryScope, totals, people, uniCountry, paperCounts, state.timeWindow, geoSizeMetric, state.subfield, projection]);

  // A shorter window is measured against the full period (same metric and domain), so it visibly shrinks.
  const reference = useMemo(() => {
    if (countryScope || state.timeWindow === "all") return;
    if (totals) return heatReference(projectInstitutions(weightsOfTotals(totals.allPeople, totals.allPapers, geoSizeMetric), totals.countries, projection));
    // Citations over all time are otherwise the corpus h-index; the window counts yearly citations, so the
    // yardstick has to count those too.
    const full =
      geoSizeMetric === "citations"
        ? allPeople.map((p) => ({ ...p, quantum_h_index: sum(Object.values(p.yearly ?? {}), (y) => y.citations) }))
        : allPeople;
    const countries = universityCountryMap(allPeople);
    const values = institutionWeights(full, countries, allPaperCounts, "all", geoSizeMetric, state.subfield);
    return heatReference(projectInstitutions(values, countries, projection));
  }, [countryScope, totals, allPeople, allPaperCounts, state.timeWindow, geoSizeMetric, state.subfield, projection]);

  // Universities present in the drilled-into country, rolled up by city
  // (CITY_UNIS) so a multi-university city can collapse to one node and
  // burst open on hover instead of showing overlapping same-city pies.
  const cityNodes = useMemo(() => {
    if (!countryScope) return [];
    const uniAgg = new Map(
      uniAggs.filter((u) => uniCountry.get(u.name) === countryScope && UNI_GEO[u.name]).map((u) => [u.name, u.agg]),
    );
    if (!uniAgg.size) return [];

    const maxUniVal = Math.max(1, ...[...uniAgg.values()].map((a) => sizeMetricValue(a, geoSizeMetric)));
    // Widened (was [6, 20]) for the same increased-contrast reason as
    // countryNodes' scale above.
    const rUni = scaleSqrt().domain([0, maxUniVal]).range([4, 26]);

    const raw = Object.entries(CITY_UNIS)
      .filter(([city]) => CITY_COUNTRY[city] === countryScope)
      .map(([city, unis]) => {
        const members = unis.filter((u) => uniAgg.has(u));
        if (!members.length) return null;
        const pts = unis.map((u) => projection(UNI_GEO[u]) ?? [0, 0]);
        const x = mean(pts, (p) => p[0]) ?? 0;
        const y = mean(pts, (p) => p[1]) ?? 0;
        const cityVal = sum(members, (u) => sizeMetricValue(uniAgg.get(u)!, geoSizeMetric));
        return { city, x, y, members, cityVal };
      })
      .filter((g): g is NonNullable<typeof g> => g !== null);

    const maxCityVal = Math.max(1, ...raw.map((g) => g.cityVal));
    // Widened (was [10, 26]) for the same increased-contrast reason above.
    const rCity = scaleSqrt().domain([0, maxCityVal]).range([8, 32]);

    return raw.map((g): CityGroup => {
      const n = g.members.length;
      const cr = Math.max(6, rCity(g.cityVal));
      const memberR = g.members.map((u) => Math.max(3, rUni(sizeMetricValue(uniAgg.get(u)!, geoSizeMetric))));
      const maxMR = Math.max(...memberR);
      const expandR = n > 1 ? cr + 40 + maxMR : 0;
      const fan = CITY_FAN[g.city] ?? { center: 0, spread: 2.0 };
      const members: UniNode[] = g.members.map((name, i) => {
        const t = n > 1 ? i / (n - 1) - 0.5 : 0;
        const angle = fan.center + t * fan.spread;
        return {
          name,
          agg: uniAgg.get(name)!,
          r: memberR[i],
          tx: n > 1 ? Math.cos(angle) * expandR : 0,
          ty: n > 1 ? Math.sin(angle) * expandR : 0,
        };
      });
      return { city: g.city, x: g.x, y: g.y, r: cr, members };
    });
  }, [uniAggs, countryScope, uniCountry, projection, geoSizeMetric]);

  // While a domain section is hovered in the aid panel, every city-view circle resizes off its own magnitude
  // in just that domain, scaled against the biggest value across ALL THREE domains (not just the hovered one),
  // so the biggest unit is not renormalised to the ceiling on every hover. The Nordics heat does the same.
  const hoverDomainMax = useMemo(() => {
    const values = cityNodes.flatMap((c) => c.members.flatMap((m) => DOMAIN_ORDER.map((k) => m.agg.slices[k])));
    return Math.max(1, ...values);
  }, [cityNodes]);

  const hoverDomainScale = useMemo(() => {
    if (!selectedDomain) return null;
    // An exponent above the resting scaleSqrt's 0.5 spreads the middle out a little more.
    return scalePow().exponent(0.7).domain([0, hoverDomainMax]).range([2, 26]);
  }, [selectedDomain, hoverDomainMax]);

  // Rank of each university's own value in the hovered domain, biggest first (rank 0) — feeds rankFadeColor.
  const hoverDomainRank = useMemo(() => {
    if (!selectedDomain) return { rankOf: new Map<string, number>(), total: 0 };
    const flat = cityNodes.flatMap((c) => c.members);
    const sorted = [...flat].sort((a, b) => b.agg.slices[selectedDomain] - a.agg.slices[selectedDomain]);
    return { rankOf: new Map(sorted.map((m, i) => [m.name, i])), total: sorted.length };
  }, [selectedDomain, cityNodes]);

  // Aid panel data — same shape at both levels: an overview aggregate, a
  // {name, agg} row per unit for the top-3-by-domain lists, and each
  // domain's primary-domain people count. Drilled into a country, the units
  // are its institutions; at the Nordics-wide view, the units are countries
  // and the overview aggregate sums across all of them (paper total from
  // paperCounts when available, since no precomputed Nordics-wide distinct
  // domain breakdown exists — summing each country's own is the same
  // fallback the app already uses when a distinct count is missing).
  const countryAgg = useMemo(() => countryNodes.find((c) => c.cc === countryScope)?.agg ?? null, [countryNodes, countryScope]);

  const nordicsAgg = useMemo(
    (): GeoAggregate => ({
      people: sum(countryNodes, (c) => c.agg.people),
      papers: (totals ? totals.papers : paperCounts)?.total ?? sum(countryNodes, (c) => c.agg.papers),
      papersDistinct: totals != null || paperCounts != null,
      citations: sum(countryNodes, (c) => c.agg.citations),
      citationsWindowed: countryNodes.some((c) => c.agg.citationsWindowed),
      slices: {
        computing: sum(countryNodes, (c) => c.agg.slices.computing),
        communication: sum(countryNodes, (c) => c.agg.slices.communication),
        sensing: sum(countryNodes, (c) => c.agg.slices.sensing),
      },
      citationSlices: {
        computing: sum(countryNodes, (c) => c.agg.citationSlices.computing),
        communication: sum(countryNodes, (c) => c.agg.citationSlices.communication),
        sensing: sum(countryNodes, (c) => c.agg.citationSlices.sensing),
      },
      peopleSlices: {
        computing: sum(countryNodes, (c) => c.agg.peopleSlices.computing),
        communication: sum(countryNodes, (c) => c.agg.peopleSlices.communication),
        sensing: sum(countryNodes, (c) => c.agg.peopleSlices.sensing),
      },
    }),
    [totals, countryNodes, paperCounts],
  );

  const panelAgg = countryScope ? countryAgg : nordicsAgg;

  const countryUniAgg = useMemo(
    () => (countryScope ? uniAggs.filter((u) => uniCountry.get(u.name) === countryScope) : []),
    [countryScope, uniAggs, uniCountry],
  );

  // ---- co-authorship roads -------------------------------------------------------------------------
  const [coauthorLinks, setCoauthorLinks] = useState<CoauthorLinks | null>(null);
  useEffect(() => {
    let alive = true;
    loadCoauthorLinks().then((l) => alive && setCoauthorLinks(l));
    return () => {
      alive = false;
    };
  }, []);
  // Every road ends at a university's own coordinate, on the overview as in a country. One without a
  // coordinate gets no road.
  const roadNodes = useMemo<RoadNode[]>(() => {
    if (!coauthorLinks || totals) return [];
    const countries = universityCountryMap(allPeople);
    const names = new Set(coauthorLinks.universities.flatMap(([a, b]) => [a, b]));
    return [...names].flatMap((id) => {
      const cc = countries.get(id);
      const point = UNI_GEO[id] && projection(UNI_GEO[id]);
      if (!cc || !point || (countryScope && cc !== countryScope)) return [];
      return [{ id, x: point[0] + (countryScope ? 0 : overviewShift(cc)), y: point[1], r: countryScope ? 3.5 : 2.8 }];
    });
  }, [coauthorLinks, totals, allPeople, projection, countryScope]);
  const roadRows = useMemo(() => {
    const ids = new Set(roadNodes.map((n) => n.id));
    return (coauthorLinks?.universities ?? []).filter(([a, b]) => ids.has(a) && ids.has(b));
  }, [coauthorLinks, roadNodes]);
  const allRoadPairs = useMemo(() => windowedPairs(roadRows, "all"), [roadRows]);
  const roadPairs = useMemo(() => windowedPairs(roadRows, state.timeWindow), [roadRows, state.timeWindow]);
  const roadActive = useMemo(() => new Set(countryScope && hoverTitle ? [hoverTitle] : []), [countryScope, hoverTitle]);
  // Every pair of the hovered university, for its card: the map leaves out the counts it has no room for, and
  // has no road between universities at the same point.
  const sharedPapers = (p: (typeof roadPairs)[number]) => Math.round(state.subfield ? p.domains[state.subfield] : p.papers);
  const shared = roadPairs
    .filter((p) => (roadActive.has(p.a) || roadActive.has(p.b)) && sharedPapers(p) > 0)
    .sort((p, q) => sharedPapers(q) - sharedPapers(p));
  const unroaded = new Set(samePointPairs(roadNodes, shared));
  const roadBlocks = useMemo(() => {
    const composition = compositionFor(countryScope);
    return composition ? logoBoxes(composition, compositionFit(composition, VIEW_W, VIEW_H), countryUniAgg.map((u) => u.name)) : undefined;
  }, [countryScope, countryUniAgg]);

  // Whichever count reads as the map's own headline number right now — when
  // Geo is sized by citations, the aid panel/hover card switch to citations
  // too (both the head total and the per-domain breakdown below) so the
  // displayed figures match what's actually driving node size.
  const sizeByCitations = geoSizeMetric === "citations";
  const sizeByPeople = geoSizeMetric === "people";
  // which per-domain breakdown / unit word the aid panel shows for the current "Size by"
  const panelSlicesKey = sizeByCitations ? "citationSlices" : sizeByPeople ? "peopleSlices" : "slices";

  // ---- cross-zoom between the Nordics and a country --------------------------------------------------
  // The projection is refitted per scope, so the scenes differ only by a scale and a shift. On a scope
  // change the previous scene is kept for a moment: it zooms to where it lands in the new fit while
  // fading out, and the new scene zooms in from where it would have been while fading in.
  const countryComposition = compositionFor(countryScope);
  const inspected = (cc: string) => hover?.title === (COUNTRY_LABELS[cc] ?? cc);
  const scene = (
    <>
        <g className="geo-land">
          {!countryScope
            ? COUNTRY_ORDER.map((cc) => {
                const label = COUNTRY_LABELS[cc] ?? cc;
                const node = countryNodes.find((c) => c.cc === cc);
                return (
                  <path
                    key={cc}
                    className="geo-outline"
                    data-cc={cc}
                    transform={`translate(${overviewShift(cc)},0)`}
                    data-hovered={inspected(cc) ? "" : undefined}
                    data-hoverable={node ? "" : undefined}
                    onMouseEnter={node ? (e) => setHover({ x: e.clientX, y: e.clientY, title: label, agg: node.agg }) : undefined}
                    onMouseLeave={node ? () => setHover(null) : undefined}
                    onClick={
                      node
                        ? () => {
                            // the path unmounts with the Nordics view, so no mouseleave ever clears the hover
                            setHover(null);
                            dispatch({ type: "SET_SCOPE", scope: "country:" + cc });
                          }
                        : undefined
                    }
                    d={outlinePaths[cc]}
                  />
                );
              })
            : <path className="geo-outline" data-cc={countryScope} d={outlinePaths[countryScope]} />}
        </g>

        {countryScope && roadNodes.length > 0 && (
          <CoauthorRoads nodes={roadNodes} allPairs={allRoadPairs} pairs={roadPairs} activeIds={roadActive} domain={state.subfield} maxWidth={12} blocked={roadBlocks} />
        )}

        {!countryScope ? (
          <>
            <UniversityHeatmap
              nodes={heatNodes}
              reference={reference}
              order={DOMAIN_ORDER}
              colour={totals ? totals.colour : state.subfield ? DOMAIN_COLORS_VIVID[state.subfield] : undefined}
              unit={totals ? `${totals.label} ${geoSizeMetric}` : state.subfield ? `${DOMAIN_LABELS[state.subfield]} ${geoSizeMetric}` : geoSizeMetric}
            />
            {roadNodes.length > 0 && (
              <UniversityRoads
                nodes={roadNodes}
                allPairs={allRoadPairs}
                pairs={roadPairs}
                domain={state.subfield}
                onChoose={(name) => dispatch({ type: "SET_SCOPE", scope: "country:" + uniCountry.get(name) })}
              />
            )}
          </>
        ) : countryComposition ? (
          <CountryLogos
            composition={countryComposition}
            fit={compositionFit(countryComposition, VIEW_W, VIEW_H)}
            projection={projection}
            institutions={countryUniAgg}
            activeName={hover?.title ?? null}
            onHover={(item, anchor, preferred) => setHover({ x: 0, y: 0, title: item.name, agg: item.agg, anchor, preferred })}
            onLeave={() => setHover(null)}
            onChoose={(name) => dispatch({ type: "SET_SCOPE", scope: name })}
          />
        ) : (
          <>
            {cityNodes.map((city) => (
              <CityNode
                key={city.city}
                city={city}
                split={countryCentre ? [countryCentre[0] - city.x, countryCentre[1] - city.y] : undefined}
                hoveredName={hover?.title ?? null}
                onHoverMember={(e, node) => setHover({ x: e.clientX, y: e.clientY, title: node.name, agg: node.agg })}
                onLeaveMember={() => setHover(null)}
                onClickMember={(name) => dispatch({ type: "SET_SCOPE", scope: name })}
                hoveredDomain={selectedDomain}
                domainScale={hoverDomainScale}
                domainRank={hoverDomainRank}
              />
            ))}
            <g className="geo-labels">
              {cityNodes.map((city) => (
                <CityNode
                  key={city.city}
                  city={city}
                  hoveredName={null}
                  onHoverMember={() => {}}
                  onLeaveMember={() => {}}
                  onClickMember={() => {}}
                  hoveredDomain={selectedDomain}
                  domainScale={hoverDomainScale}
                  domainRank={hoverDomainRank}
                  labelsOnly
                />
              ))}
            </g>
          </>
        )}
    </>
  );
  const sceneKey = countryScope ?? "all";
  const view = useMemo<ViewXform>(() => {
    const [tx, ty] = projection.translate();
    return { k: projection.scale(), tx, ty };
  }, [projection]);
  const lastScene = useRef<SceneSnapshot | null>(null);
  const zoomTimer = useRef(0);
  // dir: "in" = Nordics -> a country, "out" = a country -> Nordics, "swap" = anything else (a plain cross-zoom).
  const [transition, setTransition] = useState<{ from: SceneSnapshot; dir: "in" | "out" | "swap"; cc: string | null } | null>(null);
  // On a scope change `lastScene` still holds the previous scene (the recording effect below runs after).
  useLayoutEffect(() => {
    const prev = lastScene.current;
    if (!prev || prev.key === sceneKey) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const fromCountry = prev.key === "all" ? null : prev.key;
    const dir = !fromCountry && countryScope ? "in" : fromCountry && !countryScope ? "out" : "swap";
    setTransition({ from: prev, dir, cc: dir === "in" ? countryScope : dir === "out" ? fromCountry : null });
    window.clearTimeout(zoomTimer.current);
    zoomTimer.current = window.setTimeout(() => setTransition(null), GEO_ZOOM_MS + 60);
  }, [sceneKey]);
  useLayoutEffect(() => {
    lastScene.current = { key: sceneKey, scene, view };
  });
  useEffect(() => () => window.clearTimeout(zoomTimer.current), []);
  // new scene -> where it sits in the old fit (its starting pose); old scene -> where it sits in the new fit
  const zoomVars = (s: number, tx: number, ty: number): CSSProperties =>
    ({ "--s": s, "--bx": `${tx}px`, "--by": `${ty}px` }) as CSSProperties;
  // Match the camera to the zoomed country's shifted position on the overview, in either direction.
  const shift = transition?.cc ? overviewShift(transition.cc) : 0;
  const from = transition?.from.view;
  const fromX = (from?.tx ?? 0) + (transition?.dir === "in" ? shift : 0);
  const toX = view.tx + (transition?.dir === "out" ? shift : 0);
  const ratio = from ? from.k / view.k : 1;
  const inStyle = from ? zoomVars(ratio, fromX - ratio * toX, from.ty - ratio * view.ty) : undefined;
  const outStyle = from ? zoomVars(1 / ratio, toX - fromX / ratio, view.ty - from.ty / ratio) : undefined;

  // Drilling in, the leaving Nordics scene is drawn ON TOP, so the Nordics heat fades out above the
  // new map's land; the other way round, the arriving Nordics scene is on top.
  // The country's own outline is drawn by the zooming scene only: the leaving Nordics scene skips it when
  // drilling in, and the arriving one waits when drilling out.
  // leaving a country that shows logos (no bubbles to merge): the logos go at once and the zoom starts at once
  const outOfLogos = transition?.dir === "out" && compositionFor(transition.cc) !== null;
  const leavingLayer = transition && (
    <g key="leaving" className="geo-scene geo-scene-out" data-logos={outOfLogos || undefined} data-skip={transition.dir === "in" ? (transition.cc ?? undefined) : undefined} style={outStyle}>
      {transition.from.scene}
    </g>
  );
  const currentLayer = (
    <g
      key="current"
      className={"geo-scene" + (transition ? " geo-scene-in" : "")}
      data-logos={outOfLogos || undefined}
      data-skip={transition?.dir === "out" ? (transition.cc ?? undefined) : undefined}
      style={inStyle}
    >
      {scene}
    </g>
  );

  return (
    <div className="geo-view" style={{ paddingRight: panelReserve() }}>
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="geo-svg"
        data-dir={transition?.dir}
        style={{ "--geo-ms": `${GEO_ZOOM_MS}ms` } as CSSProperties}
      >
        <defs>
          <filter id="institution-greyscale" colorInterpolationFilters="sRGB">
            <feColorMatrix type="saturate" values="0" />
          </filter>
        </defs>
        {transition?.dir === "in" ? (
          <>
            {currentLayer}
            {leavingLayer}
          </>
        ) : (
          <>
            {leavingLayer}
            {currentLayer}
          </>
        )}
      </svg>

      {panelAgg && (
        <PanelHeaderSlot>
          {totals ? (
            <DomainLine
              key={totals.id}
              segments={totals.niches.map((n) => ({ ...n, value: scopeCount(geoSizeMetric === "papers" ? n.papers : n.people, countryScope) }))}
              allLabel={`All ${SHARD_LABELS[totals.id].toLowerCase()}`}
              total={panelAgg[geoSizeMetric]}
              metric={geoSizeMetric}
              selected={totals.niche}
              onSelect={(niche) => dispatch({ type: "SET_NICHE", niche })}
              colour={totals.colour}
              note={[nicheNote(totals), countryScope ? null : NO_ROADS_NOTE].filter(Boolean).join(" ") || undefined}
            />
          ) : (
            <DomainLine
              key="quantum"
              segments={DOMAIN_ORDER.map((id) => ({ id, label: DOMAIN_LABELS[id], colour: DOMAIN_COLORS_VIVID[id], value: panelAgg[panelSlicesKey][id] }))}
              allLabel="All domains"
              total={panelAgg[geoSizeMetric]}
              metric={geoSizeMetric}
              selected={state.subfield}
              onSelect={(subfield) => dispatch({ type: "SET_SUBFIELD", subfield })}
              note={countryScope || !roadNodes.length ? undefined : ROADS_NOTE}
            />
          )}
        </PanelHeaderSlot>
      )}

      {hover && countryScope && (
        hover.anchor ? (
          <StudyHoverCard
            key={hover.title}
            anchor={hover.anchor}
            preferred={hover.preferred ?? "right"}
          >
            <div className="title">{hover.anchor ? studyInstitutionName(hover.title) : hover.title}</div>
          <div className="row">
            <span>People</span>
            <b>{fmtInt(hover.agg.people)}</b>
          </div>
          <div className="row">
            <span>{sizeByCitations ? "Citations" : `${totals?.label ?? "Quantum"} papers`}</span>
            <b>{fmtInt(sizeByCitations ? hover.agg.citations : hover.agg.papers)}</b>
          </div>
          {!totals && DOMAIN_ORDER.map((k) => {
            const total = DOMAIN_ORDER.reduce((s, kk) => s + hover.agg.slices[kk], 0) || 1;
            return (
              <div className="row" key={k}>
                <span>
                  <i className="domain-dot" style={{ background: hover.anchor ? DOMAIN_COLORS_VIVID[k] : DOMAIN_SHADES[k] }} />
                  {DOMAIN_LABELS[k]}
                </span>
                <b>{Math.round((100 * hover.agg.slices[k]) / total)}%</b>
              </div>
            );
          })}
          {shared.length > 0 && (
            <div className="geo-shared">
              <div className="row geo-shared-head">
                <span>{state.subfield ? `Shared papers, ${DOMAIN_LABELS[state.subfield].toLowerCase()} part` : "Shared papers"}, within {COUNTRY_LABELS[countryScope]}</span>
              </div>
              {shared.map((p) => {
                const partner = p.a === hover.title ? p.b : p.a;
                return (
                  <div className="row" key={partner}>
                    <span>{studyInstitutionName(partner)}{unroaded.has(p) && ", same map point"}</span>
                    <b>{fmtInt(sharedPapers(p))}</b>
                  </div>
                );
              })}
            </div>
          )}
          <div className="geo-caveat">
            {sizeByPeople
              ? totals
                ? (totals.niche ? "Authors with at least 4 papers of the field here and one or more in this subfield." : "Authors with at least 4 papers of the field here, each counted once.")
                : "Authors in the corpus, each counted once."
              : sizeByCitations
              ? hover.agg.citationsWindowed
                ? "Citations from papers published in the selected window, summed per author — co-authored work may count more than once."
                : "Summed corpus h-index across authors — an influence proxy, not a raw citation count."
              : hover.agg.papersDistinct
                ? "Distinct papers — a co-authored work is counted once here."
                : "Papers per person — co-authored work may count more than once."}
          </div>
          </StudyHoverCard>
        ) : (
          <div className="geo-hover-card glass-panel" style={{ left: hover.x + 18, top: hover.y + 18 }}>
            <div className="title">{hover.anchor ? studyInstitutionName(hover.title) : hover.title}</div>
          <div className="row">
            <span>People</span>
            <b>{fmtInt(hover.agg.people)}</b>
          </div>
          <div className="row">
            <span>{sizeByCitations ? "Citations" : `${totals?.label ?? "Quantum"} papers`}</span>
            <b>{fmtInt(sizeByCitations ? hover.agg.citations : hover.agg.papers)}</b>
          </div>
          {!totals && DOMAIN_ORDER.map((k) => {
            const total = DOMAIN_ORDER.reduce((s, kk) => s + hover.agg.slices[kk], 0) || 1;
            return (
              <div className="row" key={k}>
                <span>
                  <i className="domain-dot" style={{ background: hover.anchor ? DOMAIN_COLORS_VIVID[k] : DOMAIN_SHADES[k] }} />
                  {DOMAIN_LABELS[k]}
                </span>
                <b>{Math.round((100 * hover.agg.slices[k]) / total)}%</b>
              </div>
            );
          })}
          <div className="geo-caveat">
            {sizeByPeople
              ? totals
                ? (totals.niche ? "Authors with at least 4 papers of the field here and one or more in this subfield." : "Authors with at least 4 papers of the field here, each counted once.")
                : "Authors in the corpus, each counted once."
              : sizeByCitations
              ? hover.agg.citationsWindowed
                ? "Citations from papers published in the selected window, summed per author — co-authored work may count more than once."
                : "Summed corpus h-index across authors — an influence proxy, not a raw citation count."
              : hover.agg.papersDistinct
                ? "Distinct papers — a co-authored work is counted once here."
                : "Papers per person — co-authored work may count more than once."}
          </div>
          </div>
        )
      )}
    </div>
  );
}
