// The Domains plot of a field with more than three subfields: one corner per
// subfield, a person at the weighted mean of the corners.
// Ported from deep-ontology's app/src/lab/domainPolygon.ts (MIT).
import type { FieldAxes } from "../types/fieldPeople";
import { hexRadius, type HexItem } from "./hexbin.ts";

/** Below this much room for the plot, labels are set smaller. */
const COMPACT_WIDTH = 640;
/** Side labels are broken into lines of about this many letters. */
const SIDE_LINE = 12;
const LINE_HEIGHT = 1.25;
const EDGE = 14;
/** Kept free above and below: the view and cog buttons, the footer and the note. */
const TOP_ROOM = 84;
const BOTTOM_ROOM = 116;

export interface PolygonCorner {
  id: string;
  /** From the centre of the polygon. */
  x: number;
  y: number;
  rgb: [number, number, number];
  lines: string[];
  labelX: number;
  labelY: number;
  anchor: "start" | "middle" | "end";
}

export interface DomainPolygon {
  cx: number;
  cy: number;
  corners: PolygonCorner[];
  gridRadius: number;
  compact: boolean;
}

function breakLabel(name: string, limit: number): string[] {
  const lines: string[] = [];
  for (const word of name.toUpperCase().replace(/ & /g, " &\u00a0").split(" ")) {
    const last = lines.length - 1;
    if (last >= 0 && lines[last].length + 1 + word.length <= limit) lines[last] += " " + word;
    else lines.push(word);
  }
  return lines;
}

/** `width` is what the scope panel leaves free. Corners run clockwise from the top, in the given order. */
export function domainPolygon(subfields: FieldAxes["subfields"], width: number, height: number): DomainPolygon {
  const compact = width < COMPACT_WIDTH;
  const letter = compact ? 9 : 10.5;
  const lineHeight = (compact ? 11 : 13) * LINE_HEIGHT;
  const directions = subfields.map((_, i) => {
    const angle = (2 * Math.PI * i) / subfields.length;
    return { x: Math.sin(angle), y: -Math.cos(angle) };
  });
  const labels = subfields.map((s, i) => {
    const side = Math.abs(directions[i].x) > 0.3;
    const lines = breakLabel(s.name, side ? SIDE_LINE : 40);
    return { side, lines, width: Math.max(...lines.map((l) => l.length)) * letter, height: lines.length * lineHeight };
  });

  const gapFor = (radius: number, halfWidth: number) => hexRadius((2 * radius * halfWidth) / 0.6) * 1.35 + 8;
  const halfWidth = Math.max(...directions.map((d) => d.x));
  const depth = Math.max(...directions.map((d) => d.y));
  const labelHeight = Math.max(...labels.map((l) => l.height));
  // The gap grows with the polygon, so it is allowed for at the largest size the height admits.
  const tallest = Math.max(50, (height - TOP_ROOM - BOTTOM_ROOM) / (1 + depth));
  const gap = gapFor(tallest, halfWidth);
  const room = labels.flatMap((l, i) => (l.side ? [(width / 2 - EDGE - gap - l.width) / Math.abs(directions[i].x)] : []));
  const radius = Math.max(50, Math.min(tallest - (labelHeight + gap) / (1 + depth) * 2, ...room));
  const span = radius * (1 + depth);

  const corners = subfields.map((s, i): PolygonCorner => {
    const x = radius * directions[i].x;
    const y = radius * directions[i].y;
    const n = parseInt(s.colour.slice(1), 16);
    const { side, lines, height: h } = labels[i];
    return {
      id: s.id,
      x,
      y,
      rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255],
      lines,
      labelX: x + (side ? Math.sign(x) * gap : 0),
      labelY: y + (side ? 0 : Math.sign(y) * (gap + h / 2)),
      anchor: side ? (x > 0 ? "start" : "end") : "middle",
    };
  });
  return {
    cx: width / 2,
    cy: TOP_ROOM + (height - TOP_ROOM - BOTTOM_ROOM - span) / 2 + radius,
    corners,
    gridRadius: hexRadius((2 * radius * halfWidth) / 0.6),
    compact,
  };
}

/** Where a mix sits, from the centre of the polygon, and its colour. With four corners or more, different mixes can share a place. */
export function projectMix({ corners }: Pick<DomainPolygon, "corners">, mix: readonly number[]): HexItem {
  const sum = mix.reduce((a, b) => a + b, 0) || 1;
  const mean = (of: (c: PolygonCorner) => number) => corners.reduce((total, c, i) => total + (of(c) * (mix[i] ?? 0)) / sum, 0);
  return { cx: mean((c) => c.x), cy: mean((c) => c.y), colorRgb: [mean((c) => c.rgb[0]), mean((c) => c.rgb[1]), mean((c) => c.rgb[2])] };
}

export const cssRgb = (rgb: readonly number[]) => `rgb(${rgb.map(Math.round).join(", ")})`;

export interface SpreadDot {
  cx: number;
  cy: number;
  fill: string;
}

const MAX_SPACING = 9;
const MIN_SPACING = 3;
/** And never more than this share of the polygon's radius: in a small plot, people with nearly the same mix would be pushed far apart. */
const SPACING_SHARE = 0.025;
/** The largest pile of people with one mix may reach this far from its place, as a share of the polygon's radius. */
const PILE_REACH = 0.28;
/** Rings searched around a place before a dot is left on top of the others. */
const MAX_RINGS = 36;

type Placed = { id: string; mix: readonly number[] };
const placeKey = ({ cx, cy }: HexItem) => `${cx.toFixed(2)},${cy.toFixed(2)}`;

/** Distance between two dots: closer together where many people share a mix, so a pile stays near its place and does not read as different mixes. */
export function dotSpacing(polygon: DomainPolygon, people: Placed[]): number {
  const piles = new Map<string, number>();
  for (const p of people) {
    const key = placeKey(projectMix(polygon, p.mix));
    piles.set(key, (piles.get(key) ?? 0) + 1);
  }
  const largest = Math.max(1, ...piles.values());
  // A pile in a corner only has the corner's angle to fill.
  const angle = Math.PI * (1 - 2 / polygon.corners.length);
  const radius = Math.hypot(polygon.corners[0].x, polygon.corners[0].y);
  return Math.max(MIN_SPACING, Math.min(MAX_SPACING, SPACING_SHARE * radius, PILE_REACH * radius * Math.sqrt((0.55 * angle) / largest)));
}

/**
 * One dot per person. Many share a mix exactly: the first keeps the place and
 * the others take the nearest free spot around it, inside the polygon. For
 * display only; the density bins always use projectMix().
 */
export function spreadDots(polygon: DomainPolygon, people: Placed[], spacing: number): Map<string, SpreadDot> {
  const dots = new Map<string, SpreadDot>();
  const { corners } = polygon;
  // Dots by grid cell, so a spot is checked against its neighbours only.
  const grid = new Map<string, { x: number; y: number }[]>();
  const cell = (v: number) => Math.floor(v / spacing);
  const free = (x: number, y: number) => {
    for (let i = cell(x) - 1; i <= cell(x) + 1; i++) {
      for (let j = cell(y) - 1; j <= cell(y) + 1; j++) {
        if (grid.get(`${i},${j}`)?.some((d) => (d.x - x) ** 2 + (d.y - y) ** 2 < (spacing - 0.01) ** 2)) return false;
      }
    }
    return true;
  };
  const inside = (x: number, y: number) =>
    corners.every((a, i) => {
      const b = corners[(i + 1) % corners.length];
      return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= -1e-6;
    });
  // A spot taken once stays taken, so people with the same place carry on where the last one stopped.
  const reached = new Map<string, { ring: number; step: number }>();

  for (const person of people) {
    const item = projectMix(polygon, person.mix);
    const { cx, cy, colorRgb } = item;
    let spot = { x: cx, y: cy };
    if (!free(cx, cy)) {
      const place = placeKey(item);
      const at = reached.get(place) ?? { ring: 1, step: 0 };
      reached.set(place, at);
      // At the centre there is no inward: rounding noise must not pick one per person.
      const inward = Math.hypot(cx, cy) < 0.5 ? 0 : Math.atan2(-cy, -cx);
      search: for (; at.ring <= MAX_RINGS; at.ring++, at.step = 0) {
        while (at.step < at.ring * 6) {
          const i = at.step++;
          const angle = inward + ((i % 2 ? -1 : 1) * Math.ceil(i / 2) * Math.PI) / (3 * at.ring);
          const x = cx + spacing * at.ring * Math.cos(angle);
          const y = cy + spacing * at.ring * Math.sin(angle);
          if (inside(x, y) && free(x, y)) {
            spot = { x, y };
            break search;
          }
        }
      }
    }
    const key = `${cell(spot.x)},${cell(spot.y)}`;
    const near = grid.get(key);
    if (near) near.push(spot);
    else grid.set(key, [spot]);
    dots.set(person.id, { cx: spot.x, cy: spot.y, fill: cssRgb(colorRgb) });
  }
  return dots;
}
