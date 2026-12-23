import { useId, useMemo } from "react";
import { DOMAIN_ORDER } from "../../lib/geoAggregate";
import { DOMAIN_COLORS_VIVID } from "../../lib/ternary";
import type { DomainShares } from "../../types";

/** One university on the map, in scene coordinates, with what it weighs at rest and in each domain. */
export interface HeatPoint {
  x: number;
  y: number;
  rest: number;
  slices: DomainShares;
}

// The field is smooth, so it is sampled at half the scene's resolution and scaled up by the browser; the
// sharp edges (coasts, borders) come from the vector clip path, so they stay crisp on any display.
const CELL = 2;
/** Gaussian radius of one university, in scene units (the biggest circles had a radius of about 2.5 sigma). */
const SIGMA = 15;
/** Intensity is (density / max) ^ GAMMA: a little below the square root the circles' radius used, standing in
 * for their minimum radius, so Iceland or Latvia still show. */
const GAMMA = 0.4;
const MAX_ALPHA = 0.93;

type Rgb = [number, number, number];
const hexRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const darken = (c: Rgb, t: number): Rgb => c.map((v) => v * (1 - t)) as Rgb;

/** [cool end, hot end] of each ramp: the circles' grey at rest, the domain's own colour otherwise. */
const RAMPS = {
  rest: [hexRgb("#5f5f58"), hexRgb("#1c1c19")] as const,
  ...(Object.fromEntries(
    DOMAIN_ORDER.map((k) => [k, [hexRgb(DOMAIN_COLORS_VIVID[k]), darken(hexRgb(DOMAIN_COLORS_VIVID[k]), 0.45)] as const]),
  ) as Record<keyof DomainShares, readonly [Rgb, Rgb]>),
};

/** Additive density: every point adds its own Gaussian, so neighbouring universities sum up. */
function density(points: HeatPoint[], value: (p: HeatPoint) => number, cols: number, rows: number): Float32Array {
  const field = new Float32Array(cols * rows);
  const sigma = SIGMA / CELL;
  const reach = Math.ceil(sigma * 4);
  for (const p of points) {
    const w = value(p);
    if (!(w > 0)) continue;
    const px = p.x / CELL;
    const py = p.y / CELL;
    for (let j = Math.max(0, Math.floor(py - reach)); j <= Math.min(rows - 1, Math.ceil(py + reach)); j++) {
      for (let i = Math.max(0, Math.floor(px - reach)); i <= Math.min(cols - 1, Math.ceil(px + reach)); i++) {
        const d2 = (i + 0.5 - px) ** 2 + (j + 0.5 - py) ** 2;
        field[j * cols + i] += w * Math.exp(-d2 / (2 * sigma * sigma));
      }
    }
  }
  return field;
}

function paint(field: Float32Array, max: number, ramp: readonly [Rgb, Rgb], cols: number, rows: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext("2d");
  if (!ctx || !(max > 0)) return "";
  const image = ctx.createImageData(cols, rows);
  const [cool, hot] = ramp;
  for (let n = 0; n < field.length; n++) {
    const v = Math.min(1, field[n] / max) ** GAMMA;
    for (let c = 0; c < 3; c++) image.data[n * 4 + c] = cool[c] + (hot[c] - cool[c]) * v;
    image.data[n * 4 + 3] = 255 * MAX_ALPHA * v;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

function renderLayers(points: HeatPoint[], width: number, height: number) {
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const peak = (f: Float32Array) => f.reduce((m, v) => Math.max(m, v), 0);
  const rest = density(points, (p) => p.rest, cols, rows);
  const domains = DOMAIN_ORDER.map((k) => density(points, (p) => p.slices[k], cols, rows));
  // One maximum for the three domains, so switching between them stays comparable.
  const domainMax = Math.max(...domains.map(peak));
  return [
    { key: "rest" as const, href: paint(rest, peak(rest), RAMPS.rest, cols, rows) },
    ...DOMAIN_ORDER.map((k, i) => ({ key: k, href: paint(domains[i], domainMax, RAMPS[k], cols, rows) })),
  ];
}

/**
 * The heat surface of the Nordics view. All four pictures (at rest and per domain) are drawn when the data
 * changes, so pointing at a domain only crossfades between them.
 */
export function HeatLayer({
  points,
  domain,
  land,
  width,
  height,
  intro,
}: {
  points: HeatPoint[];
  domain: keyof DomainShares | null;
  /** outline paths of the countries: the heat shows on land only */
  land: (string | undefined)[];
  width: number;
  height: number;
  intro: boolean;
}) {
  const clipId = useId();
  const layers = useMemo(() => renderLayers(points, width, height), [points, width, height]);
  return (
    <g className="geo-heat" data-intro={intro ? "" : undefined} aria-hidden="true">
      <clipPath id={clipId}>
        {/* one path for all the land: with a single child the browser clips by geometry instead of building a
            mask, which stalled the zoom for seconds */}
        <path d={land.join("")} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        {layers.map(
          (layer) =>
            layer.href && (
              <image
                key={layer.key}
                className="geo-heat-layer"
                data-layer={layer.key}
                data-on={layer.key === (domain ?? "rest") || undefined}
                href={layer.href}
                width={width}
                height={height}
                preserveAspectRatio="none"
              />
            ),
        )}
      </g>
    </g>
  );
}
