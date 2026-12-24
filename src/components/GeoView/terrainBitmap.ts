// The multicolour ink under the contours, drawn once into a bitmap. As live SVG inside a <pattern> (a blur over
// dozens of clipped wedges) the browser redrew all of it on every frame the contours moved, which stuttered.
export type TerrainCell = {
  x: number;
  y: number;
  /** SVG points of the ground this summit colours */
  bounds: string;
  parts: { key: string; start: number; end: number }[];
};

const WIDTH = 1000;
const HEIGHT = 700;
/** bitmap pixels per scene unit: enough for high-DPI screens, and the ink is blurred anyway */
const SCALE = 2;
const RADIUS = 112;
const KEPT = 8;
const cache = new Map<string, string>();
// a CPU canvas: reading a GPU one back into the data URL took several times longer
const READABLE = { willReadFrequently: true };

function canvas() {
  const el = document.createElement("canvas");
  el.width = WIDTH * SCALE;
  el.height = HEIGHT * SCALE;
  return el;
}

function draw(cells: TerrainCell[], colours: Record<string, string>, neutral: string) {
  const wedges = canvas();
  const ctx = wedges.getContext("2d", READABLE) as CanvasRenderingContext2D;
  ctx.scale(SCALE, SCALE);
  for (const { x, y, bounds, parts } of cells) {
    ctx.save();
    ctx.beginPath();
    bounds.split(" ").forEach((point, i) => {
      const [px, py] = point.split(",").map(Number);
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.clip();
    for (const { key, start, end } of parts) {
      ctx.fillStyle = colours[key] ?? neutral;
      ctx.beginPath();
      if (parts.length > 1) ctx.moveTo(x, y);
      ctx.arc(x, y, RADIUS, start, end);
      ctx.fill();
    }
    // every summit's ink fades to neutral towards its foothills (`neutral` is #rrggbb, the suffix is its alpha)
    const fade = ctx.createRadialGradient(x, y, 0, x, y, 38);
    fade.addColorStop(0.24, neutral + "00");
    fade.addColorStop(0.61, neutral + "85");
    fade.addColorStop(1, neutral);
    ctx.fillStyle = fade;
    ctx.beginPath();
    ctx.arc(x, y, RADIUS, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }
  const out = canvas();
  const ink = out.getContext("2d", READABLE) as CanvasRenderingContext2D;
  ink.fillStyle = neutral;
  ink.fillRect(0, 0, out.width, out.height);
  // softens the seams between wedges; a browser without canvas filters just keeps them crisp
  ink.filter = `blur(${1.2 * SCALE}px)`;
  ink.drawImage(wedges, 0, 0);
  return out.toDataURL();
}

/** A data URL of the ink for these cells; the same cells come back without redrawing. */
export function terrainBitmap(cells: TerrainCell[], colours: Record<string, string>, neutral: string) {
  const key = JSON.stringify(cells.map(({ x, y, bounds, parts }) => [x, y, bounds, parts]));
  let url = cache.get(key);
  if (!url) {
    url = draw(cells, colours, neutral);
    cache.set(key, url);
    if (cache.size > KEPT) cache.delete(cache.keys().next().value!);
  }
  return url;
}
