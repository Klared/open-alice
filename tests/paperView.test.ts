import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { cameraDistanceToFit, type CameraFitPoint } from "../src/lib/cameraFit.ts";

// The app imports without extensions, which Node does not resolve by itself.
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith("./") && !/\.\w+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
});
const { topicFrame, topicPoint } = await import("../src/lib/topicLayout.ts");

const TAN = Math.tan((32 * Math.PI) / 360);
const ICON = 28.7 * Math.tan((40 * Math.PI) / 360);
const fit = (points: CameraFitPoint[], w: number, h: number) => cameraDistanceToFit(points, TAN, w / h, w, h, ICON, 80);
const box = (x: number, y: number): CameraFitPoint[] => [-x, x].flatMap((a) => [-y, y].map((b) => ({ x: a, y: b, z: 0, width: 0.3, height: 0.5 })));

test("every paper stays inside the stage at any size", () => {
  for (const [w, h] of [[888, 802], [564, 684], [356, 330], [447, 466], [1200, 300]]) {
    for (const points of [box(0.2, 5), box(4, 5), box(9, 1)]) {
      const d = fit(points, w, h);
      for (const p of points) {
        const icon = (d * TAN) / ICON; // icons keep their size on screen
        assert.ok(Math.abs(p.x) + (p.width / 2) * icon <= d * TAN * (w / h) + 1e-9, `x at ${w}x${h}`);
        assert.ok(Math.abs(p.y) + (p.height / 2) * icon <= d * TAN + 1e-9, `y at ${w}x${h}`);
      }
    }
  }
});

test("a tall column fills most of the stage's height", () => {
  const d = fit(box(0.2, 5), 888, 802);
  assert.ok(5 / (d * TAN) > 0.85);
});

test("a narrower stage never brings the camera closer", () => {
  assert.ok(fit(box(4, 5), 356, 502) > fit(box(4, 5), 888, 502));
});

const paper = (wid: number, year: number, ux: number | null, uy: number | null) =>
  ({ wid, year, ux, uy, citations: 0, authors: 1, sensing: 1, communication: 0, computing: 0, title: "", doi: "", fwci: null });

test("the first year sits at the foot of the axis", () => {
  const papers = [paper(1, 2001, 0.2, 0.3), paper(2, 2001, 0.4, 0.3), paper(3, 2010, 0.8, 0.9), paper(4, 1990, null, null)];
  const frame = topicFrame(papers);
  assert.equal(frame.firstYear, 2001); // the 1990 paper has no position
  const [a, b] = papers.slice(0, 2).map((p) => topicPoint(p as { ux: number; uy: number }, frame));
  assert.ok(Math.abs(a[0] + b[0]) < 1e-9 && Math.abs(a[1] + b[1]) < 1e-9);
});

test("one paper, and none, still give a usable layout", () => {
  const one = paper(1, 2020, 0.5, 0.5);
  assert.deepEqual(topicPoint(one as { ux: number; uy: number }, topicFrame([one])), [0, 0]);
  assert.ok(Number.isFinite(topicFrame([]).scale));
});
