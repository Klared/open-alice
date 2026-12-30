// Co-authorship drawn as a road network on the geo map: pairs heading the same
// way share roads (laid out in screen space, road-like but not real roads), and
// a hovered place's collaborations are pulled out of them as separate lanes.

import { curveBasis, line } from "d3-shape";
import { timeWindowCutoff } from "./people.ts";
import type { DomainShares, TimeWindow } from "../types";

/** One year: [papers, sensing, communication, computing]; the domain values are summed shares. */
type YearCell = [number, number, number, number];
/** [a, b, total, {year: cell}] as written by scripts/build_coauthor_links.py */
export type LinkRow = [string, string, number, Record<string, YearCell>];

export interface CoauthorLinks {
  universities: LinkRow[];
  countries: LinkRow[];
}

export interface RoadNode {
  /** Node key (a country code or a university name). */
  id: string;
  x: number;
  y: number;
  /** Drawn radius of the node, so labels can keep clear of it. */
  r?: number;
}

export interface PairFlow {
  a: string;
  b: string;
  papers: number;
  /** Papers per domain (summed shares), adding up to `papers`. */
  domains: DomainShares;
}

export interface Route extends PairFlow {
  key: string;
  d: string;
  /** The route's points from a to b (for placing labels along it). */
  points: [number, number][];
}

/** Papers per pair inside the time window, with their domain split. */
export function windowedPairs(rows: LinkRow[], window: TimeWindow, currentYear?: number): PairFlow[] {
  const cutoff = window === "all" ? -Infinity : timeWindowCutoff(window, currentYear);
  const out: PairFlow[] = [];
  for (const [a, b, , years] of rows) {
    const f: PairFlow = {
      a,
      b,
      papers: 0,
      domains: { sensing: 0, communication: 0, computing: 0 },
    };
    for (const [y, [n, s, cm, cp]] of Object.entries(years)) {
      if (Number(y) < cutoff) continue;
      f.papers += n;
      f.domains.sensing += s;
      f.domains.communication += cm;
      f.domains.computing += cp;
    }
    if (f.papers > 0) out.push(f);
  }
  return out;
}

type Pt = { x: number; y: number };

/** A road network laid out in screen space: road stretches between forks, and each pair as a list of them. */
export interface RoadLayout {
  chains: Pt[][];
  /** Per pair: chain index, or ~index when the pair travels it backwards. */
  routes: { pair: PairFlow; path: number[] }[];
}

// ---- layout parameters (screen px) -----------------------------------------------------------------
const JUNCTION_SPACING = 34; // spacing of the jittered junction points scattered between the stops
const NEIGHBOURS = 10;
const REUSE_COST = 0.35; // a road already built costs this fraction, so later pairs join it
const THROUGH_STOP_COST = 8; // roads go around other stops rather than through them
const SMOOTHING = 3; // Chaikin passes over each road stretch
const MERGE_PX = 2; // stops closer than this share a vertex (same city)

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Chaikin corner cutting, keeping both ends in place: turns a jagged polyline into a flowing road. */
function chaikin(pts: Pt[], passes: number): Pt[] {
  let out = pts;
  for (let k = 0; k < passes && out.length > 2; k++) {
    const next: Pt[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const p = out[i];
      const q = out[i + 1];
      next.push({ x: 0.75 * p.x + 0.25 * q.x, y: 0.75 * p.y + 0.25 * q.y }, { x: 0.25 * p.x + 0.75 * q.x, y: 0.25 * p.y + 0.75 * q.y });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/**
 * Grows a road network between the stops. A jittered lattice of junction
 * points fills the space between them and every point is joined to its
 * Gabriel neighbours; pairs are then routed heaviest first along the cheapest
 * path, where an already-built road costs less than a new one, so pairs heading
 * the same way share roads. The built roads are cut at forks and stops and
 * smoothed. Lay it out from all years: periods and domains then change the
 * widths and colours, and never move a road.
 */
export function layoutRoadNetwork(nodes: RoadNode[], pairs: PairFlow[]): RoadLayout {
  const verts: (Pt & { stop: boolean })[] = [];
  const vertOf = new Map<string, number>();
  for (const n of nodes) {
    let v = verts.findIndex((p) => Math.hypot(p.x - n.x, p.y - n.y) < MERGE_PX);
    if (v < 0) {
      v = verts.length;
      verts.push({ x: n.x, y: n.y, stop: true });
    }
    vertOf.set(n.id, v);
  }
  const nStops = verts.length;
  if (nStops < 2) return { chains: [], routes: [] };

  const pad = JUNCTION_SPACING;
  const xs = verts.map((p) => p.x);
  const ys = verts.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...ys) - pad, Math.max(...ys) + pad];
  const rand = mulberry32(11);
  const rowH = JUNCTION_SPACING * 0.866;
  for (let row = 0, y = y0; y <= y1; row++, y += rowH) {
    for (let x = x0 + (row % 2 ? JUNCTION_SPACING / 2 : 0); x <= x1; x += JUNCTION_SPACING) {
      const jx = x + (rand() - 0.5) * JUNCTION_SPACING * 0.7;
      const jy = y + (rand() - 0.5) * JUNCTION_SPACING * 0.7;
      let clear = true;
      for (let k = 0; k < nStops; k++) if (Math.hypot(verts[k].x - jx, verts[k].y - jy) < JUNCTION_SPACING * 0.5) clear = false;
      if (clear) verts.push({ x: jx, y: jy, stop: false });
    }
  }

  const edges: { a: number; b: number; len: number }[] = [];
  const adj: { to: number; e: number }[][] = verts.map(() => []);
  const seen = new Set<number>();
  for (let i = 0; i < verts.length; i++) {
    const near = verts
      .map((p, j) => ({ j, d: (p.x - verts[i].x) ** 2 + (p.y - verts[i].y) ** 2 }))
      .filter((c) => c.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, NEIGHBOURS);
    for (const { j, d } of near) {
      const key = Math.min(i, j) * verts.length + Math.max(i, j);
      if (seen.has(key)) continue;
      seen.add(key);
      const mx = (verts[i].x + verts[j].x) / 2;
      const my = (verts[i].y + verts[j].y) / 2;
      if (verts.some((p, k) => k !== i && k !== j && (p.x - mx) ** 2 + (p.y - my) ** 2 < d / 4)) continue;
      const e = edges.length;
      edges.push({ a: i, b: j, len: Math.sqrt(d) });
      adj[i].push({ to: j, e });
      adj[j].push({ to: i, e });
    }
  }

  const used = new Uint8Array(edges.length);
  const route = (src: number, dst: number): number[] => {
    const dist = new Float64Array(verts.length).fill(Infinity);
    const via = new Int32Array(verts.length).fill(-1);
    const done = new Uint8Array(verts.length);
    dist[src] = 0;
    for (;;) {
      let u = -1;
      for (let k = 0; k < verts.length; k++) if (!done[k] && dist[k] < Infinity && (u < 0 || dist[k] < dist[u])) u = k;
      if (u < 0 || u === dst) break;
      done[u] = 1;
      for (const { to, e } of adj[u]) {
        let c = edges[e].len * (used[e] ? REUSE_COST : 1);
        if (verts[to].stop && to !== dst) c *= THROUGH_STOP_COST;
        if (dist[u] + c < dist[to]) {
          dist[to] = dist[u] + c;
          via[to] = e;
        }
      }
    }
    const path: number[] = [];
    for (let v = dst; v !== src && via[v] >= 0; ) {
      path.push(via[v]);
      v = edges[via[v]].a === v ? edges[via[v]].b : edges[via[v]].a;
    }
    return path.reverse();
  };

  const edgePaths: { pair: PairFlow; src: number; edges: number[] }[] = [];
  for (const pair of [...pairs].sort((p, q) => q.papers - p.papers)) {
    const va = vertOf.get(pair.a);
    const vb = vertOf.get(pair.b);
    if (va == null || vb == null || va === vb) continue;
    const path = route(va, vb);
    path.forEach((e) => (used[e] = 1));
    edgePaths.push({ pair, src: va, edges: path });
  }

  // cut the built roads into chains at stops and forks
  const deg = new Int32Array(verts.length);
  edges.forEach((e, i) => {
    if (used[i]) {
      deg[e.a]++;
      deg[e.b]++;
    }
  });
  const isBreak = (v: number) => verts[v].stop || deg[v] !== 2;
  const chainOfEdge = new Int32Array(edges.length).fill(-1);
  const chainStart: number[] = [];
  const rawChains: Pt[][] = [];
  for (let start = 0; start < verts.length; start++) {
    if (!isBreak(start)) continue;
    for (const { e: first } of adj[start]) {
      if (!used[first] || chainOfEdge[first] >= 0) continue;
      const idx = rawChains.length;
      const pts: Pt[] = [verts[start]];
      let v = start;
      let e = first;
      for (;;) {
        chainOfEdge[e] = idx;
        v = edges[e].a === v ? edges[e].b : edges[e].a;
        pts.push(verts[v]);
        if (isBreak(v)) break;
        const next = adj[v].find((n) => used[n.e] && chainOfEdge[n.e] < 0);
        if (!next) break;
        e = next.e;
      }
      chainStart.push(start);
      rawChains.push(pts);
    }
  }

  const routes = edgePaths.map(({ pair, src, edges: path }) => {
    const out: number[] = [];
    let v = src;
    for (const e of path) {
      const idx = chainOfEdge[e];
      if (out.length && (out[out.length - 1] === idx || out[out.length - 1] === ~idx)) {
        v = edges[e].a === v ? edges[e].b : edges[e].a;
        continue; // still on the same chain
      }
      out.push(chainStart[idx] === v ? idx : ~idx);
      v = edges[e].a === v ? edges[e].b : edges[e].a;
    }
    return { pair, path: out };
  });

  return { chains: rawChains.map((c) => chaikin(c, SMOOTHING)), routes };
}

const networks = new Map<string, RoadLayout>();

/**
 * `layoutRoadNetwork`, worked out once per map. A zoom mounts the leaving map
 * anew and projects the arriving one again, which would otherwise repeat the
 * same layout just as the animation starts.
 */
export function roadNetwork(nodes: RoadNode[], pairs: PairFlow[]): RoadLayout {
  const key = JSON.stringify([nodes.map((n) => [n.id, n.x, n.y]), pairs.map((p) => [p.a, p.b, p.papers])]);
  let network = networks.get(key);
  if (!network) networks.set(key, (network = layoutRoadNetwork(nodes, pairs)));
  return network;
}

/** The same roads carrying other counts of the same pairs; a pair without any leaves the network. */
export function withFlows(layout: RoadLayout, pairs: PairFlow[]): RoadLayout {
  const flows = new Map(pairs.map((p) => [`${p.a}|${p.b}`, p]));
  const routes = layout.routes.flatMap((r) => {
    const pair = flows.get(`${r.pair.a}|${r.pair.b}`);
    return pair ? [{ pair, path: r.path }] : [];
  });
  return { chains: layout.chains, routes };
}

/** Pairs whose universities have the same coordinate, so no road can join them. */
export function samePointPairs(nodes: RoadNode[], pairs: PairFlow[]): PairFlow[] {
  const at = new Map(nodes.map((n) => [n.id, n]));
  return pairs.filter(({ a, b }) => {
    const [p, q] = [at.get(a), at.get(b)];
    return p && q && Math.hypot(p.x - q.x, p.y - q.y) < MERGE_PX;
  });
}

const smooth = line<Pt>()
  .x((p) => p.x)
  .y((p) => p.y)
  .curve(curveBasis);

export function roadPath(pts: Pt[]): string {
  return smooth(pts) ?? "";
}

/** Shift each point of a line sideways by `off` px (positive = left of the direction of travel). */
function offsetLine(pts: Pt[], off: number): Pt[] {
  if (!off || pts.length < 2) return pts;
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: p.x - ((b.y - a.y) / len) * off, y: p.y + ((b.x - a.x) / len) * off };
  });
}

/**
 * The given routes as separate lanes: where several of them share a road
 * they run side by side, each as wide as `laneWidth` says, centred on the road.
 */
export function laneRoutes(layout: RoadLayout, routes: RoadLayout["routes"], laneWidth: (p: PairFlow) => number): (Route & { width: number })[] {
  const w = routes.map((r) => laneWidth(r.pair));
  const users = new Map<number, number[]>();
  routes.forEach((r, i) =>
    r.path.forEach((c) => {
      const idx = c < 0 ? ~c : c;
      if (!users.has(idx)) users.set(idx, []);
      users.get(idx)!.push(i);
    }),
  );
  const offsetOf = new Map<string, number>();
  users.forEach((list, chain) => {
    const sorted = [...list].sort((p, q) => w[q] - w[p]);
    const lanes: number[] = [];
    sorted.forEach((r, k) => (k % 2 ? lanes.push(r) : lanes.unshift(r)));
    let x = -lanes.reduce((s, r) => s + w[r], 0) / 2;
    for (const r of lanes) {
      offsetOf.set(`${chain}:${r}`, x + w[r] / 2);
      x += w[r];
    }
  });
  return routes.map((r, i) => {
    const pts: Pt[] = [];
    for (const c of r.path) {
      const idx = c < 0 ? ~c : c;
      const lane = offsetLine(layout.chains[idx], offsetOf.get(`${idx}:${i}`) ?? 0);
      pts.push(...(c < 0 ? [...lane].reverse() : lane));
    }
    return { ...r.pair, key: `${r.pair.a}|${r.pair.b}`, d: roadPath(pts), points: pts.map((p) => [p.x, p.y] as [number, number]), width: w[i] };
  });
}

let linksPromise: Promise<CoauthorLinks | null> | null = null;

export function loadCoauthorLinks(): Promise<CoauthorLinks | null> {
  linksPromise ??= fetch("data/coauthor_links.json")
    .then((res) => (res.ok ? (res.json() as Promise<CoauthorLinks>) : null))
    .catch(() => null);
  return linksPromise;
}
