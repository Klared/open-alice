import assert from "node:assert/strict";
import { test } from "node:test";
import { domainPolygon, dotSpacing, projectMix, spreadDots } from "../src/lib/domainPolygon.ts";
import { hexAlpha } from "../src/lib/hexbin.ts";

const NAMES = ["Deposition & Growth", "Patterning & Pattern Transfer", "Characterization & Metrology", "Integration & Packaging", "Fifth", "Sixth", "Seventh"];
const COLOURS = ["#ff0000", "#00ff00", "#0000ff", "#808080", "#101010", "#202020", "#303030"];
const subfields = (n: number) => NAMES.slice(0, n).map((name, i) => ({ id: `s${i}`, name, colour: COLOURS[i] }));
const near = (a: number, b: number, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, `${a} is not ${b}`);

test("four corners run clockwise from the top in the given order", () => {
  const { corners } = domainPolygon(subfields(4), 1092, 900);
  assert.deepEqual(corners.map((c) => c.id), ["s0", "s1", "s2", "s3"]);
  assert.deepEqual(corners.map((c) => [Math.sign(Math.round(c.x)) + 0, Math.sign(Math.round(c.y)) + 0]), [[0, -1], [1, 0], [0, 1], [-1, 0]]);
});

test("a person sits at, and is coloured by, the weighted mean of the corners", () => {
  for (const n of [3, 4, 5, 7]) {
    const polygon = domainPolygon(subfields(n), 1092, 900);
    polygon.corners.forEach((c, i) => {
      const pure = projectMix(polygon, polygon.corners.map((_, j) => (i === j ? 1 : 0)));
      near(pure.cx, c.x);
      near(pure.cy, c.y);
      assert.deepEqual(pure.colorRgb, c.rgb);
    });
    const even = projectMix(polygon, polygon.corners.map(() => 1 / n));
    near(even.cx, 0);
    near(even.cy, 0);
  }
  const four = domainPolygon(subfields(4), 1092, 900);
  const mixed = projectMix(four, [0.75, 0.25, 0, 0]);
  near(mixed.cx, four.corners[1].x * 0.25);
  near(mixed.cy, four.corners[0].y * 0.75);
  // What the view warns about: opposite pairs meet in the middle.
  const a = projectMix(four, [0.5, 0, 0.5, 0]);
  const b = projectMix(four, [0, 0.5, 0, 0.5]);
  near(a.cx, b.cx);
  near(a.cy, b.cy);
});

test("labels stay on the plot, for any number of corners and width", () => {
  for (const n of [3, 4, 5, 6, 7]) {
    for (const [width, height] of [[552, 700], [552, 900], [932, 800], [1092, 900], [1572, 1080]]) {
      const p = domainPolygon(subfields(n), width, height);
      for (const c of p.corners) {
        const w = Math.max(...c.lines.map((l) => l.length)) * (p.compact ? 9 : 10.5);
        const x = p.cx + c.labelX;
        const [left, right] = c.anchor === "start" ? [x, x + w] : c.anchor === "end" ? [x - w, x] : [x - w / 2, x + w / 2];
        const where = `${n} corners, ${width}x${height}, ${c.id}`;
        assert.ok(left >= 0 && right <= width, `${where}: ${left}..${right}`);
        assert.ok(p.cy + c.labelY > 60 && p.cy + c.labelY < height - 60, `${where}: y ${p.cy + c.labelY}`);
      }
    }
  }
});

test("identical people are spread apart, inside the polygon, one dot each", () => {
  const polygon = domainPolygon(subfields(4), 1092, 900);
  const people = Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, mix: i < 120 ? [1, 0, 0, 0] : [0.25, 0.25, 0.25, 0.25] }));
  const dots = spreadDots(polygon, people, 6);
  assert.equal(dots.size, 200);
  near(dots.get("p0")!.cx, polygon.corners[0].x);
  near(dots.get("p0")!.cy, polygon.corners[0].y);
  const all = [...dots.values()];
  const r = Math.abs(polygon.corners[0].y);
  all.forEach((d, i) => {
    assert.ok(Math.abs(d.cx) + Math.abs(d.cy) <= r + 1e-3);
    for (let j = 0; j < i; j++) assert.ok(Math.hypot(d.cx - all[j].cx, d.cy - all[j].cy) >= 5.98);
  });
  assert.deepEqual([...spreadDots(polygon, people, 6)], [...dots]);
});

test("a very large university is placed quickly and completely", () => {
  const polygon = domainPolygon(subfields(4), 1092, 900);
  const people = Array.from({ length: 8000 }, (_, i) => {
    const mix = [0, 0, 0, 0];
    mix[i % 4] += 0.5;
    mix[(i >> 2) % 4] += 0.5;
    return { id: `p${i}`, mix };
  });
  const start = performance.now();
  const dots = spreadDots(polygon, people, dotSpacing(polygon, people));
  const took = performance.now() - start;
  assert.equal(dots.size, 8000);
  assert.ok(took < 1500, `${took} ms`);
  for (const d of dots.values()) assert.ok(Number.isFinite(d.cx) && Number.isFinite(d.cy));
});

test("a large pile of one mix stays near its corner", () => {
  const polygon = domainPolygon(subfields(4), 1092, 900);
  const people = Array.from({ length: 300 }, (_, i) => ({ id: `p${i}`, mix: [1, 0, 0, 0] }));
  const corner = polygon.corners[0];
  for (const d of spreadDots(polygon, people, dotSpacing(polygon, people)).values()) {
    assert.ok(Math.hypot(d.cx - corner.x, d.cy - corner.y) < 0.4 * Math.abs(corner.y));
  }
});

test("the logarithmic shade keeps the ends of the linear one", () => {
  for (const log of [false, true]) {
    near(hexAlpha(1, 700, log), 0.12);
    near(hexAlpha(700, 700, log), 0.92);
  }
  assert.ok(hexAlpha(10, 700, true) > hexAlpha(10, 700));
});
