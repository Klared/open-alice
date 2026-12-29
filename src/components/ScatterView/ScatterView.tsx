import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { select } from "d3-selection";
import "d3-transition"; // augments Selection with .transition() used below
import { scaleLinear, scaleSqrt } from "d3-scale";
import { max } from "d3-array";
import {
  forceSimulation,
  forceX,
  forceY,
  forceManyBody,
  forceCollide,
  forceLink,
  type SimulationNodeDatum,
  type SimulationLinkDatum,
} from "d3-force";
import { useAppState } from "../../state/AppState";
import { representationFor, isScatterMode, canPlace } from "../../lib/representation";
import { useScopeHover } from "../../state/scopeHoverContext";
import { externalInventors, isPatentHolder, type CoPatent, type ExternalInventor } from "../../lib/patents";
import { CoPatentsContext } from "../../state/CoPatentsContext";
import { studyInstitutionName } from "../../lib/studyInstitutionName";
import { panelReserve } from "../ScopePanel/layout";
import { filterByTimeWindow, matchesPersonSearch } from "../../lib/people";
import type { Collaborations, Dataset, Person } from "../../types";
import type { FieldAxes } from "../../types/fieldPeople";
import { cssRgb, domainPolygon, dotSpacing, projectMix, spreadDots } from "../../lib/domainPolygon";
import {
  hasShares,
  ternaryUnit,
  domainColorOf,
  dominantDomainOf,
  boundaryPairOf,
  DOMAIN_COLORS_PRIMARY,
  TRI,
  type DomainKey,
} from "../../lib/ternary";
import { BOX_ROWS, BOX_COLS, computeBoxBins } from "../../lib/boxplot";
import { hexRadius, hexbinCells, hexagonPath, hexAlpha, cssRgbToTuple } from "../../lib/hexbin";
import Tooltip from "../Tooltip/Tooltip";
import BoxPlotLayer from "./BoxPlotLayer";
import FieldNote from "./FieldNote";
import { unplacedReason } from "./unplacedReason";
import "./ScatterView.css";

interface ScatterViewProps {
  dataset: Dataset;
  people: Person[]; // already scoped to the current institution
  collaborations?: Collaborations | null;
  knownPersonIds?: Set<string>;
  /** The field of `people` when it is not Quantum. */
  field?: FieldAxes | null;
}

const MARGIN = 90;

// Primary domain (clusters) reads a bit small at the shared point radius —
// bumped up just for this glyph rather than the shared radiusScale, which
// also drives Domain mix/Axes sizing. The collide force's boost is kept
// LARGER than the render boost on purpose — it's the spacing between
// circles, not the circles themselves, so the visible dot can be smaller
// while the sim still keeps them loosely apart.
const CLUSTER_R_BOOST = 1.5;
const CLUSTER_COLLIDE_BOOST = 2.1;

// ---- Quantum-only jitter (Axes/cartesian mode only) ----------------------
// A large share of "quantum-only" people (every one of their papers is
// quantum-tagged) share the EXACT same x/y coordinate — one coordinate has
// 57 people stacked on top of each other — which only matters in cartesian
// mode since Domains projects a different, unaffected ternary position.
// Deterministic (seeded by the stable person.id) so a given person always
// jitters to the same spot on every render/zoom/pan — no visible jumping.
const QUANTUM_JITTER_MAGNITUDE = 0.02; // data-space units, domain is ~[-1,1]

/** Basic FNV-1a-style string hash -> unsigned 32-bit int. */
function hashStringFNV1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Two independent pseudo-random floats in [-1, 1], pure function of `id` —
 * salted differently per axis so x/y offsets aren't correlated. */
function jitterOffsetsOf(id: string): { dx: number; dy: number } {
  const hx = hashStringFNV1a(`${id}|x`);
  const hy = hashStringFNV1a(`${id}|y`);
  return {
    dx: ((hx % 20000) / 10000 - 1) * QUANTUM_JITTER_MAGNITUDE,
    dy: ((hy % 20000) / 10000 - 1) * QUANTUM_JITTER_MAGNITUDE,
  };
}

/** All of this person's papers are quantum-tagged (or, in another field, of that field) — the population that
 * collides onto shared coordinates in cartesian mode (see jitter above). */
function isQuantumOnly(p: Person): boolean {
  if (p.fieldRecord) return (p.fieldRecord.field_share ?? 0) >= 1;
  return p.total_papers != null && p.total_papers > 0 && p.total_papers === p.quantum_papers;
}

// The three unordered domain pairs, each already in the same canonical
// DOMAIN_ORDER boundaryPairOf returns — so `${a}-${b}` is a stable id both
// here (building the zebra <pattern> defs) and at each point's fill lookup.
const BOUNDARY_PAIRS: [DomainKey, DomainKey][] = [
  ["sensing", "communication"],
  ["sensing", "computing"],
  ["communication", "computing"],
];

// Time-window preset swap, staged so each movement can be read on its own:
// 1) leaving dots fade out, 2) the rest glide to their new spots, 3) joining
// dots grow in. Keep in step with the .staged rules in ScatterView.css; the
// total is how long leaving circles stay mounted.
const WINDOW_SWAP_MS = 1750;

/** A point's size and shade follow the researcher's corpus h-index (their influence within this corpus). */
function influenceOf(p: Person): number {
  return p.quantum_h_index ?? p.h_index ?? 0;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

// The patent filter is staged so each movement reads on its own. Turning it
// on: everyone without a patent fades out, then the patents grow out of their
// holders. Turning it off: the patents fold back into their holders, then the
// others return. Each stage lasts this long.
const PATENT_STAGE_MS = 420;
type PatentStage = "off" | "hiding" | "on" | "retracting";

// Ungrouping (primary-domain clusters back to the triangle) flies each dot
// from its place in its group to its triangle position; this covers the flight.
const UNGROUP_MS = 750;

// Cluster foci sit partway from the triangle's centroid to each corner
// (0 = all three at the centroid, 1 = at the corner), so the three groups
// gather nearer the middle of the plot instead of hugging its edges.
const CLUSTER_FOCUS_T = 0.4;

const FIELD_POLES = { x: { neg: "Tourist", pos: "Resident" }, y: { neg: "Thinker", pos: "Builder" } };


export default function ScatterView({ dataset, people: everyone, collaborations, knownPersonIds, field = null }: ScatterViewProps) {
  const { state, dispatch } = useAppState();
  // In the other fields many people lack the values a view needs. They are left
  // out from the start and counted in the note, never drawn at a made-up spot.
  const people = useMemo(
    () => (field ? everyone.filter((p) => canPlace(p, state.mapMode)) : everyone),
    [field, everyone, state.mapMode],
  );
  const { id: inspectedId, source: inspectedFrom, setHover } = useScopeHover();
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);

  const [size, setSize] = useState({ width: 1200, height: 800 });
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity);
  const [hoverScreen, setHoverScreen] = useState<{ x: number; y: number } | null>(null);
  const [hoveredPatent, setHoveredPatent] = useState<{ id: string; text: string; hint?: string; x: number; y: number } | null>(null);

  // A person is inspected from here (hovering their node) or from the scope
  // panel (hovering their row). Either way their node is highlighted; only a
  // hover that started here gets a tooltip at the pointer.
  const hoveredId = inspectedId;
  const hoverFromHere = inspectedFrom === "view";
  const inspectPerson = useCallback(
    (id: string | null, screen: { x: number; y: number } | null) => {
      setHover(id, "view");
      setHoverScreen(screen);
    },
    [setHover],
  );

  const representation = representationFor(state.mapMode, state.scope, !field && state.groupByPrimary);
  const filterHolders = !field && state.patentHolders && isScatterMode(state.mapMode);
  // The population every representation is drawn from. The coordinate frame
  // (xScale/yScale below) stays on the full cohort, so filtering never moves
  // the people who remain.
  const population = useMemo(() => (filterHolders ? people.filter(isPatentHolder) : people), [filterHolders, people]);

  // ---- Time-window enter/exit. Changing the preset narrows or widens
  // `people`; without this, circles for people who drop out unmount in the
  // same commit that the axes rescale, so only the survivors glide and the
  // rest vanish. Diffed DURING render (not in an effect) so the leaving
  // circles are never unmounted: they stay in the tree under the same key,
  // glide with the rescale while fading/shrinking, then are dropped by the
  // timer below. Scope changes are excluded.
  const [windowSwap, setWindowSwap] = useState<{
    people: Person[];
    window: string;
    scope: string;
    mapMode: string;
    leaving: Person[];
    entering: Set<string>;
    /** True for the whole staged sequence, even when nobody enters or leaves. */
    active: boolean;
  }>({ people, window: state.timeWindow, scope: state.scope, mapMode: state.mapMode, leaving: [], entering: new Set(), active: false });
  if (windowSwap.people !== people) {
    const sameScope = windowSwap.scope === state.scope;
    // In the other fields, picking a subfield is staged like a period.
    const animate =
      sameScope && (windowSwap.window !== state.timeWindow || (field != null && windowSwap.mapMode === state.mapMode));
    // Same window and scope, new people array (e.g. the windowed shares just
    // arrived): carry on with whatever sequence is already running.
    const carryOn = sameScope && !animate;
    const nextIds = new Set(people.map((p) => p.id));
    const prevIds = new Set(windowSwap.people.map((p) => p.id));
    setWindowSwap({
      people,
      window: state.timeWindow,
      scope: state.scope,
      mapMode: state.mapMode,
      leaving: animate ? windowSwap.people.filter((p) => !nextIds.has(p.id)) : carryOn ? windowSwap.leaving : [],
      entering: animate
        ? new Set(people.filter((p) => !prevIds.has(p.id)).map((p) => p.id))
        : carryOn
          ? windowSwap.entering
          : new Set(),
      active: animate ? true : carryOn ? windowSwap.active : false,
    });
    // A hovered circle that starts leaving goes pointer-events:none, which
    // browsers don't reliably report as a mouseleave — clear it by hand.
    if (animate && hoveredId != null && hoverFromHere && !nextIds.has(hoveredId)) inspectPerson(null, null);
  }
  const swapLeaving = windowSwap.leaving;
  // Someone leaving can only fade out where this view can place them.
  const leavingPeople = useMemo(
    () => (field ? swapLeaving.filter((p) => canPlace(p, state.mapMode)) : swapLeaving),
    [field, swapLeaving, state.mapMode],
  );
  const enteringIds = windowSwap.entering;
  const swapActive = windowSwap.active;
  useEffect(() => {
    if (!swapActive) return;
    const t = window.setTimeout(() => {
      setWindowSwap((s) => (s.leaving === swapLeaving ? { ...s, leaving: [], entering: new Set(), active: false } : s));
    }, WINDOW_SWAP_MS);
    return () => window.clearTimeout(t);
  }, [swapActive, swapLeaving, enteringIds]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // ResizeObserver over a window "resize" listener: this view's box can
    // change size from things other than the browser window resizing, and a
    // stale `size` desyncs the domains triangle/labels from the viewport.
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The plot keeps clear of the scope panel, open or folded, so folding never
  // moves anything behind it.
  const plotRight = size.width - panelReserve();

  const { xScale, yScale } = useMemo(() => {
    const xDom = Math.max(0.2, max(people, (d) => Math.abs(d.x ?? 0)) ?? 1) * 1.12;
    const yDom = Math.max(0.2, max(people, (d) => Math.abs(d.y ?? 0)) ?? 1) * 1.12;
    return {
      xScale: scaleLinear().domain([-xDom, xDom]).range([MARGIN, plotRight - MARGIN]),
      yScale: scaleLinear().domain([-yDom, yDom]).range([size.height - MARGIN, MARGIN]),
    };
  }, [people, size.height, plotRight]);

  const triX = useCallback((u: number) => MARGIN + u * (plotRight - 2 * MARGIN), [plotRight]);
  const triY = useCallback((v: number) => MARGIN + v * (size.height - 2 * MARGIN), [size.height]);

  // ---- Domains of another field: a polygon with a corner per subfield.
  const polygon = useMemo(
    () => (field && state.mapMode === "domains" ? domainPolygon(field.subfields, plotRight, size.height) : null),
    [field, state.mapMode, plotRight, size.height],
  );
  const polygonDots = useMemo(() => {
    if (!polygon || representation !== "points") return null;
    const placed = people.flatMap((p) => (p.fieldMix ? [{ id: p.id, mix: p.fieldMix }] : []));
    const spacing = dotSpacing(polygon, placed);
    return { radius: Math.min(4, spacing * 0.45), at: spreadDots(polygon, placed, spacing) };
  }, [polygon, representation, people]);

  const projectOf = useCallback(
    (p: Person): { cx: number; cy: number } => {
      if (polygon && p.fieldMix) {
        const { cx, cy } = polygonDots?.at.get(p.id) ?? projectMix(polygon, p.fieldMix);
        return { cx: polygon.cx + cx, cy: polygon.cy + cy };
      }
      const x = p.x ?? 0;
      const y = p.y ?? 0;
      // people without domain shares stay parked at their cartesian spot
      // and just fade out (below) instead of flying to a shared (0,0)
      // corner — keeps the transition legible instead of a pile-up.
      if (state.mapMode === "domains" && hasShares(p)) {
        const { ux, uy } = ternaryUnit(p);
        return { cx: triX(ux), cy: triY(uy) };
      }
      // Nudge quantum-only people apart so a stack of dozens sharing an
      // identical raw coordinate reads as a small cluster instead of one
      // point — cartesian only, and only the plotted position.
      if (state.mapMode === "cartesian" && isQuantumOnly(p)) {
        const { dx, dy } = jitterOffsetsOf(p.id);
        return { cx: xScale(x + dx), cy: yScale(y + dy) };
      }
      return { cx: xScale(x), cy: yScale(y) };
    },
    [state.mapMode, polygon, polygonDots, xScale, yScale, triX, triY],
  );

  const { radiusScale, intensityScale } = useMemo(() => {
    const domainMax = max(people, influenceOf) || 1;
    const radius = scaleSqrt().domain([0, domainMax]).range([3, 15]);
    const intensity = scaleLinear().domain([0, domainMax]).range([0.35, 1]);
    return {
      radiusScale: (p: Person) => radius(influenceOf(p)),
      intensityScale: (p: Person) => intensity(influenceOf(p)),
    };
  }, [people]);

  // ---- Box plots: Axes over a whole region. Both ways round are kept, since
  // turning them eases from one to the other.
  const boxplotActive = representation === "boxplot";
  const boxBins = useMemo(() => {
    if (!boxplotActive) return null;
    const [x0, x1] = xScale.domain();
    const [y0, y1] = yScale.domain();
    return {
      rows: computeBoxBins(population, (p) => p.y ?? 0, (p) => p.x ?? 0, [y0, y1], BOX_ROWS),
      columns: computeBoxBins(population, (p) => p.x ?? 0, (p) => p.y ?? 0, [x0, x1], BOX_COLS),
    };
  }, [boxplotActive, population, xScale, yScale]);

  // ---- Hex density: Domains over a whole region. Bins every person's
  // projected position, so it follows the ternary projection.
  const hexActive = representation === "hexdensity";
  const hexLayer = useMemo(() => {
    if (!hexActive) return null;
    if (polygon) {
      // Binned from the polygon's centre, so a change of width cannot move people between cells.
      const cells = hexbinCells(population.flatMap((p) => (p.fieldMix ? [projectMix(polygon, p.fieldMix)] : [])), polygon.gridRadius);
      return { cells, maxCount: max(cells, (c) => c.count) ?? 1, path: hexagonPath(polygon.gridRadius) };
    }
    const r = hexRadius(plotRight - 2 * MARGIN);
    const items = population.filter(hasShares).map((p) => {
      const { cx, cy } = projectOf(p);
      return { cx, cy, colorRgb: cssRgbToTuple(domainColorOf(p)) as [number, number, number] };
    });
    const cells = hexbinCells(items, r);
    const maxCount = max(cells, (c) => c.count) ?? 1;
    return { cells, maxCount, path: hexagonPath(r) };
  }, [hexActive, polygon, population, projectOf, plotRight]);

  // ---- Primary-domain groups: Domains at a university, when grouped. Each
  // person takes their primary domain's solid colour and is force-packed into
  // one of three loose groups, one per triangle corner.
  const clustersActive = representation === "clusters";

  const vennCenters = useMemo<Record<DomainKey, { x: number; y: number }>>(() => {
    return {
      sensing: { x: triX(TRI.A[0]), y: triY(TRI.A[1]) },
      communication: { x: triX(TRI.B[0]), y: triY(TRI.B[1]) },
      computing: { x: triX(TRI.C[0]), y: triY(TRI.C[1]) },
    };
  }, [triX, triY]);

  const vennCentroid = useMemo(() => {
    const corners = Object.values(vennCenters);
    return {
      x: corners.reduce((s, c) => s + c.x, 0) / corners.length,
      y: corners.reduce((s, c) => s + c.y, 0) / corners.length,
    };
  }, [vennCenters]);

  const clusterFoci = useMemo<Record<DomainKey, { x: number; y: number }>>(() => {
    const toward = (c: { x: number; y: number }) => ({
      x: vennCentroid.x + (c.x - vennCentroid.x) * CLUSTER_FOCUS_T,
      y: vennCentroid.y + (c.y - vennCentroid.y) * CLUSTER_FOCUS_T,
    });
    return {
      sensing: toward(vennCenters.sensing),
      communication: toward(vennCenters.communication),
      computing: toward(vennCenters.computing),
    };
  }, [vennCenters, vennCentroid]);

  // Domain names sit just outside their triangle corner; once people are
  // grouped by primary domain they move onto their group instead.
  const domainLabelPos = useMemo(() => {
    const OFFSET = 20;
    return (["sensing", "communication", "computing"] as const).map((key) => {
      if (clustersActive) return { key, label: key.toUpperCase(), x: clusterFoci[key].x, y: clusterFoci[key].y };
      const c = vennCenters[key];
      const dx = c.x - vennCentroid.x;
      const dy = c.y - vennCentroid.y;
      const len = Math.hypot(dx, dy) || 1;
      return { key, label: key.toUpperCase(), x: c.x + (dx / len) * OFFSET, y: c.y + (dy / len) * OFFSET };
    });
  }, [clustersActive, clusterFoci, vennCenters, vennCentroid]);

  // The sim-start effect below is keyed narrowly; it reads the current
  // projection and radius scale through this ref.
  interface ClusterSeed {
    people: Person[];
    projectOf: (p: Person) => { cx: number; cy: number };
    radiusScale: (p: Person) => number;
    foci: Record<DomainKey, { x: number; y: number }>;
    centroid: { x: number; y: number };
  }
  const clusterSeedRef = useRef<ClusterSeed>({ people: population, projectOf, radiusScale, foci: clusterFoci, centroid: vennCentroid });
  useEffect(() => {
    clusterSeedRef.current = { people: population, projectOf, radiusScale, foci: clusterFoci, centroid: vennCentroid };
  });

  interface ClusterNode extends SimulationNodeDatum {
    id: string;
    r: number;
    dominantDomain: DomainKey;
    // Someone straddling two domains (see boundaryPairOf) settles between both groups.
    boundaryPair: [DomainKey, DomainKey] | null;
  }

  const [clusterPositions, setClusterPositions] = useState<Map<string, { x: number; y: number }> | null>(null);

  useEffect(() => {
    if (!clustersActive) {
      setClusterPositions(null);
      return;
    }
    const seed = clusterSeedRef.current;
    const nodes: ClusterNode[] = [];
    for (const p of seed.people) {
      const dom = dominantDomainOf(p);
      if (!dom) continue; // no share data: excluded from the sim entirely
      const { cx, cy } = seed.projectOf(p);
      nodes.push({
        id: p.id,
        x: cx,
        y: cy,
        r: seed.radiusScale(p) * CLUSTER_COLLIDE_BOOST,
        dominantDomain: dom,
        boundaryPair: boundaryPairOf(p),
      });
    }
    const { foci, centroid } = seed;
    const focusOf = (n: ClusterNode): { x: number; y: number } => {
      if (n.boundaryPair) {
        const [a, b] = n.boundaryPair;
        return { x: (foci[a].x + foci[b].x) / 2, y: (foci[a].y + foci[b].y) / 2 };
      }
      return foci[n.dominantDomain];
    };
    const publishPositions = () => {
      setClusterPositions(new Map(nodes.map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0 }])));
    };
    const sim = forceSimulation<ClusterNode>(nodes)
      .alpha(0.7)
      .alphaDecay(0.05)
      .velocityDecay(0.62)
      .force("x", forceX<ClusterNode>((n) => focusOf(n).x).strength(0.12))
      .force("y", forceY<ClusterNode>((n) => focusOf(n).y).strength(0.12))
      // centring pull kept weaker than the domain foci so the three groups survive
      .force("cx", forceX<ClusterNode>(() => centroid.x).strength(0.03))
      .force("cy", forceY<ClusterNode>(() => centroid.y).strength(0.03))
      .force("charge", forceManyBody<ClusterNode>().strength(-3))
      .force("collide", forceCollide<ClusterNode>((n) => n.r + 1.5).strength(0.85).iterations(2))
      .stop();
    if (prefersReducedMotion()) {
      sim.tick(300);
      publishPositions();
      return;
    }
    // A few silent ticks so the first frame is not a jumbled overlap.
    for (let i = 0; i < 12; i++) sim.tick();
    publishPositions();
    sim.on("tick", publishPositions);
    sim.restart();
    return () => {
      sim.stop();
    };
    // size: the foci are baked into the forces, so a resize restarts the sim.
  }, [clustersActive, population, plotRight, size.height]);

  // ---- Ungrouping: when the groups dissolve back into the triangle, each dot
  // starts from where it stood in its group and flies to its triangle spot.
  const lastClusterPositions = useRef<Map<string, { x: number; y: number }> | null>(null);
  useEffect(() => {
    if (clusterPositions) lastClusterPositions.current = clusterPositions;
  });
  const [ungroup, setUngroup] = useState<{ from: Map<string, { x: number; y: number }>; flipped: boolean } | null>(null);
  const previousRepresentation = useRef(representation);
  useLayoutEffect(() => {
    const before = previousRepresentation.current;
    previousRepresentation.current = representation;
    if (before === "clusters" && representation === "points" && lastClusterPositions.current && !prefersReducedMotion()) {
      setUngroup({ from: lastClusterPositions.current, flipped: false });
    }
  }, [representation]);
  useEffect(() => {
    if (!ungroup) return;
    if (!ungroup.flipped) {
      // Paint the start positions first, then hand over the end positions on
      // the next frame so the CSS transition has something to run from.
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setUngroup((u) => (u ? { ...u, flipped: true } : u)));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    const t = window.setTimeout(() => setUngroup(null), UNGROUP_MS);
    return () => window.clearTimeout(t);
  }, [ungroup]);

  // ---- Patent satellites: with the patent filter on and people drawn one dot
  // each, every holder keeps their spot and their co-patents orbit them. A
  // co-patent is one node, linked to each of its inventors on screen; a holder
  // without any stays a bare dot. Its inventors from other universities float
  // around the plot on dashed links: their placement carries no axis meaning.
  const coPatents = useContext(CoPatentsContext);
  const wantSatellites = filterHolders && representation === "points";
  const [patentStage, setPatentStage] = useState<PatentStage>(wantSatellites ? "on" : "off");
  useEffect(() => {
    if (wantSatellites && (patentStage === "off" || patentStage === "retracting")) setPatentStage("hiding");
    else if (!wantSatellites && (patentStage === "on" || patentStage === "hiding")) {
      // Leaving the per-person representation altogether (e.g. out to a
      // region's box plots): nothing to retract into, so stop at once.
      setPatentStage(representation === "points" ? "retracting" : "off");
    }
  }, [wantSatellites, patentStage, representation]);
  useEffect(() => {
    if (patentStage !== "hiding" && patentStage !== "retracting") return;
    const t = window.setTimeout(
      () => setPatentStage((s) => (s === "hiding" ? "on" : s === "retracting" ? "off" : s)),
      prefersReducedMotion() ? 0 : PATENT_STAGE_MS,
    );
    return () => window.clearTimeout(t);
  }, [patentStage]);
  // Everyone without a patent is out of the picture from the first stage on
  // to the last stage off.
  const holdersOnly = patentStage !== "off";

  const holders = useMemo(
    () =>
      patentStage === "on" || patentStage === "retracting"
        ? people.filter((p) => isPatentHolder(p) && (state.mapMode !== "domains" || hasShares(p)))
        : [],
    [patentStage, people, state.mapMode],
  );
  const holderPositions = useMemo(() => new Map(holders.map((p) => [p.id, projectOf(p)])), [holders, projectOf]);

  interface PatentSimNode extends SimulationNodeDatum {
    id: string;
    kind: "person" | "patent" | "external";
    owner?: string;
    /** Person dot radius, for keeping external nodes off it. */
    r?: number;
    /** External nodes: the spot they were seeded at and are loosely held to. */
    home?: { x: number; y: number };
    title?: string;
    link?: string;
  }
  interface PatentGraphMeta {
    patents: { id: string; owner: string; title: string; link?: string }[];
    externals: (ExternalInventor & { id: string })[];
    links: { source: string; target: string; external?: boolean }[];
  }

  const peopleById = useMemo(() => new Map(dataset.people.map((p) => [p.id, p])), [dataset.people]);
  const patentSeedRef = useRef({ holders, projectOf, radiusScale, scope: state.scope, peopleById });
  useEffect(() => {
    patentSeedRef.current = { holders, projectOf, radiusScale, scope: state.scope, peopleById };
  });

  const [patentPositions, setPatentPositions] = useState<Map<string, { x: number; y: number }> | null>(null);
  const [patentGraph, setPatentGraph] = useState<PatentGraphMeta | null>(null);
  const satellitesRunning = patentStage === "on";

  useEffect(() => {
    if (patentStage === "off") {
      setPatentPositions(null);
      setPatentGraph(null);
    }
  }, [patentStage]);

  useEffect(() => {
    if (!satellitesRunning) return;
    const seed = patentSeedRef.current;
    const peopleNodes: PatentSimNode[] = seed.holders.map((p) => {
      const { cx, cy } = seed.projectOf(p);
      return { id: p.id, kind: "person", r: seed.radiusScale(p), fx: cx, fy: cy, x: cx, y: cy };
    });
    const peoplePos = new Map(peopleNodes.map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0 }]));
    const patentById = new Map<string, PatentSimNode>();
    const links: PatentGraphMeta["links"] = [];
    const drawn = new Map<string, CoPatent>();
    seed.holders.forEach((p) => {
      const anchor = peoplePos.get(p.id) ?? { x: 0, y: 0 };
      coPatents.get(p.id)?.forEach((pt) => {
        drawn.set(pt.epo_id, pt);
        const nodeId = `pat-${pt.epo_id}`;
        if (!patentById.has(nodeId)) {
          const title = pt.title || `${pt.epo_id} (no title in this export)`;
          patentById.set(nodeId, { id: nodeId, kind: "patent", owner: p.id, title, link: pt.link, x: anchor.x, y: anchor.y });
        }
        links.push({ source: nodeId, target: p.id });
      });
    });
    const patentNodes = Array.from(patentById.values());

    const clampX = (x: number) => Math.max(MARGIN, Math.min(plotRight - MARGIN, x));
    const clampY = (y: number) => Math.max(MARGIN, Math.min(size.height - 90, y));
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
    const centre = { x: mean(peopleNodes.map((n) => n.x ?? 0)), y: mean(peopleNodes.map((n) => n.y ?? 0)) };
    const externals = externalInventors([...drawn.values()], seed.scope, seed.peopleById).map((e) => ({ ...e, id: `ext-${e.identity}` }));
    const externalNodes: PatentSimNode[] = externals.map((e, i) => {
      const anchors = e.patentIds.map((epoId) => patentById.get(`pat-${epoId}`)!);
      const ax = mean(anchors.map((n) => n.x ?? 0));
      const ay = mean(anchors.map((n) => n.y ?? 0));
      e.patentIds.forEach((epoId) => links.push({ source: `pat-${epoId}`, target: e.id, external: true }));
      // Away from the holders' middle, fanned a little so shared anchors separate.
      const angle = Math.atan2(ay - centre.y, ax - centre.x) + ((i % 5) - 2) * 0.25;
      const home = { x: clampX(ax + Math.cos(angle) * 90), y: clampY(ay + Math.sin(angle) * 90) };
      return { id: e.id, kind: "external", home, x: home.x, y: home.y };
    });
    const nodes = patentNodes.concat(externalNodes);
    const publish = () => setPatentPositions(new Map(nodes.map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0 }])));
    setPatentGraph({
      patents: patentNodes.map((n) => ({ id: n.id, owner: n.owner!, title: n.title!, link: n.link })),
      externals,
      links,
    });
    // forceLink replaces each link's string ends with node objects in place;
    // it gets its own copies so `links` above keeps plain ids for lookups.
    const simLinks = links.map((l) => ({ ...l }));
    const isExternal = (n: PatentSimNode) => n.kind === "external";
    // Keeps external nodes off the researchers' dots and inside the plot.
    const holdExternals = () => {
      externalNodes.forEach((n) => {
        peopleNodes.forEach((person) => {
          const dx = (n.x ?? 0) - (person.x ?? 0);
          const dy = (n.y ?? 0) - (person.y ?? 0);
          const distance = Math.hypot(dx, dy) || 1;
          const overlap = (person.r ?? 0) + 12 - distance;
          if (overlap <= 0) return;
          n.x = (n.x ?? 0) + (dx / distance) * overlap * 0.5;
          n.y = (n.y ?? 0) + (dy / distance) * overlap * 0.5;
        });
        n.x = clampX(n.x ?? 0);
        n.y = clampY(n.y ?? 0);
      });
    };
    const sim = forceSimulation<PatentSimNode>(peopleNodes.concat(nodes))
      .force(
        "link",
        forceLink<PatentSimNode, SimulationLinkDatum<PatentSimNode> & { external?: boolean }>(simLinks)
          .id((n) => n.id)
          // External links are long and weak, so patents stay by their local authors.
          .distance((l) => (l.external ? 90 : 24))
          .strength((l) => (l.external ? 0.04 : 0.6)),
      )
      .force("charge", forceManyBody<PatentSimNode>().strength((n) => (isExternal(n) ? -70 : -16)))
      .force("collide", forceCollide<PatentSimNode>((n) => (isExternal(n) ? 11 : n.kind === "patent" ? 5 : 2)).strength(0.9))
      .force("home-x", forceX<PatentSimNode>((n) => n.home?.x ?? 0).strength((n) => (isExternal(n) ? 0.12 : 0)))
      .force("home-y", forceY<PatentSimNode>((n) => n.home?.y ?? 0).strength((n) => (isExternal(n) ? 0.12 : 0)))
      .force("hold", holdExternals)
      .stop();
    if (prefersReducedMotion()) {
      sim.tick(300);
      publish();
      return;
    }
    // No silent warm-up here: the satellites are meant to be seen moving out of their holders.
    publish();
    sim.on("tick", publish);
    sim.restart();
    return () => {
      sim.stop();
    };
    // size: holders' pinned fx/fy are baked in at creation, so a resize restarts the sim.
  }, [satellitesRunning, holders, coPatents, plotRight, size.height]);

  // Pinning a person (a click) keeps their satellites highlighted, exactly
  // when you would want to inspect them at leisure.
  const highlightedHolderId = state.pinnedPersonId ?? hoveredId;

  // Which holders a given patent is linked to — hovering a person greys out
  // every patent not in their own set.
  const patentOwners = useMemo(() => {
    const m = new Map<string, Set<string>>();
    patentGraph?.links.forEach((l) => {
      const set = m.get(l.source) ?? new Set<string>();
      set.add(l.target);
      m.set(l.source, set);
    });
    return m;
  }, [patentGraph]);

  // What a hover on a patent or an external inventor singles out: the patents
  // concerned, and everyone who invented them.
  const hoverFocus = useMemo(() => {
    if (!hoveredPatent || !patentGraph) return null;
    const external = patentGraph.externals.some((e) => e.id === hoveredPatent.id);
    const patents = new Set(
      external ? patentGraph.links.filter((l) => l.target === hoveredPatent.id).map((l) => l.source) : [hoveredPatent.id],
    );
    const inventors = new Set([...patents].flatMap((id) => [...(patentOwners.get(id) ?? [])]));
    return { external, patents, inventors };
  }, [hoveredPatent, patentGraph, patentOwners]);

  // While grouped, the sim owns each position; interaction targets (pin and
  // zoom) read from it too so they match what is on screen.
  const positionOf = useCallback(
    (p: Person): { cx: number; cy: number } => {
      if (clustersActive) {
        const pos = clusterPositions?.get(p.id);
        if (pos) return { cx: pos.x, cy: pos.y };
      }
      return projectOf(p);
    },
    [clustersActive, clusterPositions, projectOf],
  );

  const showPoints = representation === "points";
  // Leaving dots must keep their place in the DOM: React moves a keyed node that
  // changes position, and moving an SVG node cancels its running CSS transition,
  // so a leaving dot appended at the end would vanish instead of fading. Merge
  // them back in dataset order (the order `people` already has).
  const datasetOrder = useMemo(() => new Map(dataset.people.map((p, i) => [p.id, i])), [dataset.people]);
  const pointLayer = useMemo(
    () =>
      leavingPeople.length === 0
        ? people
        : [...people, ...leavingPeople].sort((a, b) => (datasetOrder.get(a.id) ?? 0) - (datasetOrder.get(b.id) ?? 0)),
    [people, leavingPeople, datasetOrder],
  );

  // ---- Box orientation: when the boxes' own control last turned them, in event time.
  const rotatedAt = useRef(-Infinity);

  // ---- d3-zoom, attached imperatively; transform mirrored into React state
  useEffect(() => {
    if (!svgRef.current) return;
    const z = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.6, 14])
      // d3's own filter, except that using a box's rotate control never pans or zooms. The boxes move on
      // the first click of a double-click, so the second can land on the plot: that one is told by time.
      .filter((event) => {
        if (event.type === "wheel") return !event.button;
        if (event.type === "dblclick" && event.timeStamp - rotatedAt.current < 600) return false;
        return !event.ctrlKey && !event.button && !(event.target as Element).closest(".box-flip");
      })
      .on("zoom", (event) => setTransform(event.transform));
    zoomRef.current = z;
    const sel = select(svgRef.current);
    sel.call(z);
    return () => {
      sel.on(".zoom", null);
    };
  }, []);

  const pinnedPerson = useMemo(
    () => (state.pinnedPersonId ? everyone.find((p) => p.id === state.pinnedPersonId) : null),
    [everyone, state.pinnedPersonId],
  );
  const hoveredPerson = useMemo(
    () => (hoveredId && hoverFromHere ? people.find((p) => p.id === hoveredId) : null),
    [people, hoveredId, hoverFromHere],
  );
  const displayedTooltipPerson = pinnedPerson ?? hoveredPerson ?? null;

  function unpin() {
    dispatch({ type: "SET_PINNED", id: null });
    if (svgRef.current && zoomRef.current) {
      select(svgRef.current).transition().duration(400).call(zoomRef.current.transform, zoomIdentity);
    }
  }

  function pinAndZoom(p: Person) {
    dispatch({ type: "SET_PINNED", id: p.id });
    if (!svgRef.current || !zoomRef.current) return;
    if (field && !canPlace(p, state.mapMode)) {
      // Nowhere to go: show the whole plot, and their card says why.
      select(svgRef.current)
        .transition()
        .duration(prefersReducedMotion() ? 0 : 400)
        .call(zoomRef.current.transform, zoomIdentity);
      return;
    }
    const { cx, cy } = positionOf(p);
    const k = 2.4;
    // Centre on the space left of the scope panel, not on the whole canvas.
    const tx = Math.max(320, plotRight) / 2 - cx * k;
    const ty = size.height / 2 - cy * k;
    select(svgRef.current)
      .transition()
      .duration(prefersReducedMotion() ? 0 : 500)
      .call(zoomRef.current.transform, zoomIdentity.translate(tx, ty).scale(k));
  }

  // To someone who may sit at another university: a collaborator or co-inventor
  // link, or an external inventor's node.
  function jumpToPerson(id: string) {
    const p = peopleById.get(id);
    if (!p) return;
    if (p.university === state.scope) {
      pinAndZoom(p);
      return;
    }
    dispatch({ type: "SET_SCOPE", scope: p.university });
    dispatch({ type: "SET_PINNED", id });
    // The new university has its own axis scales, so the zoom waits until it is
    // drawn. Someone the view filters out there is only pinned.
    const drawnThere = (!filterHolders || isPatentHolder(p)) && filterByTimeWindow([p], state.timeWindow).length > 0;
    if (drawnThere) dispatch({ type: "REQUEST_FOCUS", id });
  }

  // The scope panel (a row click) or a collaborator link asks the view to pin
  // and zoom to a person, once they are in view.
  useEffect(() => {
    if (!state.focusPersonId) return;
    const p = (field ? everyone : population).find((pp) => pp.id === state.focusPersonId);
    if (!p) return;
    pinAndZoom(p);
    dispatch({ type: "REQUEST_FOCUS", id: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.focusPersonId, population, everyone]);

  // The four poles mean the same in every field.
  const ax = field ? FIELD_POLES : dataset.meta.axes;
  // Pointing at someone in the panel who is not drawn must not dim everybody else.
  const spotlitId = field && hoveredId && !people.some((p) => p.id === hoveredId) ? null : hoveredId;
  // A corner's name follows its corner when the plot is zoomed, at the same distance.
  const cornerLabelAt = (c: { x: number; y: number; labelX: number; labelY: number }) => ({
    left: polygon ? transform.applyX(polygon.cx + c.x) + c.labelX - c.x : 0,
    top: polygon ? transform.applyY(polygon.cy + c.y) + c.labelY - c.y : 0,
  });
  const searchActive = state.search.trim() !== "";

  const pointHandlers = (p: Person) => ({
    onMouseEnter: (e: React.MouseEvent) => inspectPerson(p.id, { x: e.clientX, y: e.clientY }),
    onMouseMove: (e: React.MouseEvent) => setHoverScreen({ x: e.clientX, y: e.clientY }),
    onMouseLeave: () => inspectPerson(null, null),
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      pinAndZoom(p);
    },
  });

  return (
    <div className="scatter-view" ref={containerRef} data-representation={representation} data-field={field?.id}>
      <svg
        ref={svgRef}
        className="scatter-svg"
        width={size.width}
        height={size.height}
        onClick={() => {
          if (state.pinnedPersonId) unpin();
        }}
      >
        {clustersActive && (
          <defs>
            {BOUNDARY_PAIRS.map(([a, b]) => (
              <pattern
                key={`${a}-${b}`}
                id={`zebra-${a}-${b}`}
                width="12"
                height="12"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="12" height="12" fill={DOMAIN_COLORS_PRIMARY[a]} />
                <rect width="6" height="12" fill={DOMAIN_COLORS_PRIMARY[b]} />
              </pattern>
            ))}
          </defs>
        )}
        <g transform={`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
          {state.mapMode === "cartesian" ? (
            <g className="chrome">
              <line className="axis-cross" x1={MARGIN} x2={plotRight - MARGIN} y1={yScale(0)} y2={yScale(0)} />
              <line className="axis-cross" x1={xScale(0)} x2={xScale(0)} y1={MARGIN} y2={size.height - MARGIN} />
            </g>
          ) : polygon ? (
            <g className="chrome">
              <polygon className="tri-edge" points={polygon.corners.map((c) => `${polygon.cx + c.x},${polygon.cy + c.y}`).join(" ")} />
              {polygon.corners.map((c) => (
                <line key={c.id} className="axis-cross" x1={polygon.cx} y1={polygon.cy} x2={polygon.cx + c.x} y2={polygon.cy + c.y} />
              ))}
            </g>
          ) : (
            // The triangle fades away while people are grouped by primary domain.
            <g className="chrome tri-chrome" data-hidden={clustersActive || undefined}>
              <polygon
                className="tri-edge"
                points={`${vennCenters.sensing.x},${vennCenters.sensing.y} ${vennCenters.communication.x},${vennCenters.communication.y} ${vennCenters.computing.x},${vennCenters.computing.y}`}
              />
              <line className="axis-cross" x1={vennCentroid.x} y1={vennCentroid.y} x2={vennCenters.sensing.x} y2={vennCenters.sensing.y} />
              <line className="axis-cross" x1={vennCentroid.x} y1={vennCentroid.y} x2={vennCenters.communication.x} y2={vennCenters.communication.y} />
              <line className="axis-cross" x1={vennCentroid.x} y1={vennCentroid.y} x2={vennCenters.computing.x} y2={vennCenters.computing.y} />
            </g>
          )}

          {/* Behind every circle, so the lines never draw over a person. */}
          {patentGraph && patentPositions && (
            <g className="patent-links" data-retracting={patentStage === "retracting" || undefined}>
              {patentGraph.links.map((l, i) => {
                const source = patentPositions.get(l.source);
                const external = l.external ? patentPositions.get(l.target) : undefined;
                const target = external ? { cx: external.x, cy: external.y } : holderPositions.get(l.target);
                if (!source || !target) return null;
                const owners = patentOwners.get(l.source);
                const dim =
                  (highlightedHolderId != null && !owners?.has(highlightedHolderId)) ||
                  (hoverFocus != null && (hoverFocus.external || l.external) && !hoverFocus.patents.has(l.source));
                return (
                  <line
                    key={i}
                    className={"pat-link" + (l.external ? " external" : "") + (dim ? " dim" : "")}
                    x1={source.x}
                    y1={source.y}
                    x2={target.cx}
                    y2={target.cy}
                    strokeWidth={1 / transform.k}
                    strokeDasharray={l.external ? `${4 / transform.k} ${3 / transform.k}` : undefined}
                  />
                );
              })}
            </g>
          )}

          {showPoints &&
            pointLayer.map((p) => {
              const leaving = leavingPeople.includes(p);
              const { cx: realCx, cy: realCy } = projectOf(p);
              const groupedAt = ungroup && !ungroup.flipped ? ungroup.from.get(p.id) : undefined;
              const cx = groupedAt?.x ?? realCx;
              const cy = groupedAt?.y ?? realCy;
              const r = (polygonDots?.radius ?? radiusScale(p)) * (leaving ? 0.35 : 1);
              // In Domains, someone without domain shares has nowhere to sit:
              // they stay mounted at their Axes spot but faded out, so switching
              // views reads as a flight and fade rather than a jump cut.
              const hiddenInDomains = state.mapMode === "domains" && !canPlace(p, "domains");
              const filteredOut = holdersOnly && !isPatentHolder(p);
              const patentHoverDim = hoverFocus != null && !hoverFocus.inventors.has(p.id);
              const hoverDim = (spotlitId != null && spotlitId !== p.id) || patentHoverDim;
              const searchDim = searchActive && !matchesPersonSearch(p, state.search);
              let opacity = 0.88;
              if (hiddenInDomains || leaving || filteredOut) opacity = 0;
              else if (hoverDim) opacity *= 0.12;
              else if (searchDim) opacity *= 0.22;
              const fill =
                polygon && p.fieldMix
                  ? cssRgb(projectMix(polygon, p.fieldMix).colorRgb)
                  : state.mapMode === "domains"
                    ? domainColorOf(p)
                    : "var(--point)";
              const fillOpacity = state.mapMode === "domains" ? 1 : intensityScale(p);
              const inert = hiddenInDomains || leaving || filteredOut;
              return (
                <circle
                  key={p.id}
                  cx={cx}
                  cy={cy}
                  r={r / transform.k}
                  fill={fill}
                  fillOpacity={fillOpacity}
                  opacity={opacity}
                  style={{ pointerEvents: inert ? "none" : "auto" }}
                  className={
                    "point" +
                    (p.id === state.pinnedPersonId ? " pinned" : "") +
                    (p.id === hoveredId ? " inspected" : "") +
                    (swapActive ? " staged" : "") +
                    (leaving ? " leaving" : "") +
                    (filteredOut ? " filtered" : "") +
                    (groupedAt ? " no-flight" : "") +
                    (enteringIds.has(p.id) ? " entering" : "")
                  }
                  {...pointHandlers(p)}
                />
              );
            })}

          {clustersActive && clusterPositions && (
            <g className="agg-clusters">
              {population.filter(hasShares).map((p) => {
                const pos = clusterPositions.get(p.id);
                if (!pos) return null; // sim hasn't seeded this person yet
                const dom = dominantDomainOf(p);
                const boundary = boundaryPairOf(p);
                const fill = boundary
                  ? `url(#zebra-${boundary[0]}-${boundary[1]})`
                  : dom
                    ? DOMAIN_COLORS_PRIMARY[dom]
                    : "var(--point)";
                const r = radiusScale(p) * CLUSTER_R_BOOST;
                const hoverDim = hoveredId != null && hoveredId !== p.id;
                const searchDim = searchActive && !matchesPersonSearch(p, state.search);
                let opacity = 0.88;
                if (hoverDim) opacity *= 0.12;
                else if (searchDim) opacity *= 0.22;
                return (
                  <circle
                    key={p.id}
                    cx={pos.x}
                    cy={pos.y}
                    r={r / transform.k}
                    fill={fill}
                    fillOpacity={1}
                    opacity={opacity}
                    // the sim writes cx/cy every tick, so no CSS position transition here
                    className={"point no-flight" + (p.id === state.pinnedPersonId ? " pinned" : "") + (p.id === hoveredId ? " inspected" : "")}
                    {...pointHandlers(p)}
                  />
                );
              })}
            </g>
          )}

          {patentGraph && patentPositions && (
            <g className="agg-patents" data-retracting={patentStage === "retracting" || undefined}>
              {patentGraph.patents.map((pn) => {
                const owner = holderPositions.get(pn.owner);
                const live = patentPositions.get(pn.id);
                // Retracting: every patent folds back into its holder.
                const pos = patentStage === "retracting" && owner ? { x: owner.cx, y: owner.cy } : live;
                if (!pos) return null;
                const owners = patentOwners.get(pn.id);
                const dim =
                  (highlightedHolderId != null && !owners?.has(highlightedHolderId)) ||
                  (hoverFocus != null && hoverFocus.external && !hoverFocus.patents.has(pn.id));
                const isHovered = hoveredPatent?.id === pn.id;
                return (
                  <circle
                    key={pn.id}
                    className={"pat" + (dim ? " dim" : "") + (isHovered ? " hovered" : "")}
                    cx={pos.x}
                    cy={pos.y}
                    r={(isHovered ? 5.5 : 3.5) / transform.k}
                    strokeWidth={1 / transform.k}
                    onMouseEnter={(e) => setHoveredPatent({ id: pn.id, text: pn.title, x: e.clientX, y: e.clientY })}
                    onMouseMove={(e) => setHoveredPatent((h) => (h ? { ...h, x: e.clientX, y: e.clientY } : h))}
                    onMouseLeave={() => setHoveredPatent(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (pn.link) window.open(pn.link, "_blank", "noopener,noreferrer");
                    }}
                  />
                );
              })}
            </g>
          )}

          {patentGraph && patentPositions && patentGraph.externals.length > 0 && (
            <g className="agg-external" data-retracting={patentStage === "retracting" || undefined}>
              {patentGraph.externals.map((e) => {
                const pos = patentPositions.get(e.id);
                if (!pos) return null;
                const invented = (inventor: string) => e.patentIds.some((epoId) => patentOwners.get(`pat-${epoId}`)?.has(inventor));
                const dim =
                  (highlightedHolderId != null && !invented(highlightedHolderId)) ||
                  (hoverFocus != null && !hoverFocus.inventors.has(e.id)) ||
                  (searchActive && !matchesPersonSearch(e.person, state.search));
                const isHovered = hoveredPatent?.id === e.id;
                const count = e.patentIds.length;
                const text = `${e.person.name} · ${[...new Set(e.universities.map(studyInstitutionName))].join(", ")} · ${count} co-patent${count === 1 ? "" : "s"}`;
                const hint = `Click to open at ${studyInstitutionName(e.person.university)}`;
                return (
                  <circle
                    key={e.id}
                    className={"pat-ext" + (dim ? " dim" : "") + (isHovered ? " hovered" : "")}
                    cx={pos.x}
                    cy={pos.y}
                    r={(isHovered ? 6.5 : 5) / transform.k}
                    strokeWidth={1.2 / transform.k}
                    strokeDasharray={`${2.5 / transform.k} ${1.8 / transform.k}`}
                    onMouseEnter={(ev) => setHoveredPatent({ id: e.id, text, hint, x: ev.clientX, y: ev.clientY })}
                    onMouseMove={(ev) => setHoveredPatent((h) => (h ? { ...h, x: ev.clientX, y: ev.clientY } : h))}
                    onMouseLeave={() => setHoveredPatent(null)}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      // The node leaves with the scope change, so no mouseleave follows.
                      setHoveredPatent(null);
                      jumpToPerson(e.person.id);
                    }}
                  />
                );
              })}
            </g>
          )}

          {boxBins && (
            <BoxPlotLayer
              rows={boxBins.rows}
              columns={boxBins.columns}
              orient={state.boxOrient}
              xScale={xScale}
              yScale={yScale}
              zoom={transform.k}
              onRotate={(at) => {
                rotatedAt.current = at;
                dispatch({ type: "SET_BOX_ORIENT", orient: state.boxOrient === "h" ? "v" : "h" });
              }}
            />
          )}

          {hexLayer && (
            <g className="agg-hex" transform={polygon ? `translate(${polygon.cx},${polygon.cy})` : undefined}>
              {hexLayer.cells.map((c) => (
                <path
                  key={c.id}
                  className="hex"
                  d={hexLayer.path}
                  transform={`translate(${c.x},${c.y})`}
                  fill={`rgb(${Math.round(c.sumR / c.count)}, ${Math.round(c.sumG / c.count)}, ${Math.round(c.sumB / c.count)})`}
                  fillOpacity={hexAlpha(c.count, hexLayer.maxCount, field != null)}
                  strokeWidth={1 / transform.k}
                />
              ))}
            </g>
          )}
        </g>
      </svg>

      {state.mapMode === "cartesian" && (
        <div className="pole-labels" style={{ right: size.width - plotRight }}>
          <div className="pole pole-top">{ax.y.pos.toUpperCase()}</div>
          <div className="pole pole-bottom">{ax.y.neg.toUpperCase()}</div>
          <div className="pole pole-left">{ax.x.neg.toUpperCase()}</div>
          <div className="pole pole-right">{ax.x.pos.toUpperCase()}</div>
        </div>
      )}
      {polygon && (
        <div className={"pole-labels poly-labels" + (polygon.compact ? " compact" : "")}>
          {polygon.corners.map((c) => (
            <div key={c.id} className={"pole pole-poly " + c.anchor} style={cornerLabelAt(c)}>
              {c.lines.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
          ))}
        </div>
      )}
      {field && <FieldNote field={field} mapMode={state.mapMode} broad={!showPoints} placed={people.length} people={everyone} centre={plotRight / 2} />}
      {state.mapMode === "domains" && !field && (
        <div className="pole-labels">
          {domainLabelPos.map((p) => (
            <div
              key={p.key}
              className={"pole pole-tri" + (clustersActive ? " grouped" : "")}
              style={{ left: p.x, top: p.y }}
            >
              {p.label}
            </div>
          ))}
        </div>
      )}

      {clustersActive && (
        <div className="domain-legend">
          <div className="legend-head">Grouped by primary domain</div>
          <div className="legend-swatches">
            <span className="legend-row">
              <i className="legend-swatch" style={{ background: DOMAIN_COLORS_PRIMARY.sensing }} />
              Sensing
            </span>
            <span className="legend-row">
              <i className="legend-swatch" style={{ background: DOMAIN_COLORS_PRIMARY.communication }} />
              Communication
            </span>
            <span className="legend-row">
              <i className="legend-swatch" style={{ background: DOMAIN_COLORS_PRIMARY.computing }} />
              Computing
            </span>
            <span className="legend-row">
              <i className="legend-swatch legend-swatch-zebra" />
              Near tie
            </span>
          </div>
        </div>
      )}

      {displayedTooltipPerson &&
        (pinnedPerson ? (
          <Tooltip
            person={pinnedPerson}
            x={size.width / 2}
            y={size.height / 2 - 100}
            pinned
            onClose={unpin}
            collaborations={collaborations}
            knownPersonIds={knownPersonIds}
            onPinPerson={jumpToPerson}
            field={field}
            notice={field && !canPlace(pinnedPerson, state.mapMode) ? unplacedReason(pinnedPerson, field, state.mapMode, state.timeWindow) : null}
          />
        ) : (
          hoveredPerson &&
          hoverScreen && (
            <Tooltip
              person={hoveredPerson}
              x={hoverScreen.x}
              y={hoverScreen.y}
              pinned={false}
              collaborations={collaborations}
              knownPersonIds={knownPersonIds}
              onPinPerson={jumpToPerson}
              field={field}
            />
          )
        ))}

      {patentGraph && patentStage === "on" && (
        <PatentKey
          windowed={state.timeWindow !== "all"}
          externals={patentGraph.externals.length > 0}
        />
      )}

      {hoveredPatent && (
        <div className="pat-tooltip" style={{ left: hoveredPatent.x + 14, top: hoveredPatent.y + 14 }}>
          {hoveredPatent.text}
          {hoveredPatent.hint && <div className="pat-tooltip-hint">{hoveredPatent.hint}</div>}
        </div>
      )}
    </div>
  );
}

/**
 * What the patent dots are, said where they are seen: only co-patents are
 * drawn. The period picks researchers; patents of any year count.
 */
function PatentKey({ windowed, externals }: { windowed: boolean; externals: boolean }) {
  return (
    <div className="domain-legend patent-key" role="note">
      <div className="legend-head">Co-patents</div>
      <div className="legend-swatches">
        <span className="legend-row">
          <i className="legend-swatch patent-swatch" />
          One patent co-authored by two or more inventors
        </span>
        {externals && (
          <span className="legend-row">
            <i className="legend-swatch external-swatch" />
            Co-inventor at another university (placement is not on the axes)
          </span>
        )}
      </div>
      {windowed && <div className="patent-key-note">The period selects researchers; their patents from any year count.</div>}
    </div>
  );
}
