import assert from "node:assert/strict";
import test from "node:test";
import { placeMapCard, type Obstacle } from "../src/lib/cardPlacement.ts";
import { countLabels } from "../src/lib/countLabels.ts";
import type { RoadNode } from "../src/lib/coauthorRoads.ts";

const view = { width: 200, height: 100, viewportWidth: 1000, viewportHeight: 600 };
const anchor = { left: 400, top: 280, right: 460, bottom: 320 };
const box = (left: number, top: number, right: number, bottom: number, weight = 1000): Obstacle => ({ left, top, right, bottom, weight });
const meets = (p: { x: number; y: number }, o: Obstacle) => p.x < o.right && p.x + 200 > o.left && p.y < o.bottom && p.y + 100 > o.top;

test("a map card stands on its preferred side when nothing is in the way", () => {
  assert.deepEqual(placeMapCard({ ...view, anchor, preferred: "right", obstacles: [] }), { x: 476, y: 250, side: "right" });
});

test("a map card keeps clear of everything it can, on the screen, and always in the same place", () => {
  const obstacles = [box(470, 200, 640, 400), box(200, 200, 390, 400), box(380, 100, 480, 270), box(380, 330, 480, 500), box(760, 0, 1000, 600)];
  const input = { ...view, anchor, preferred: "right" as const, obstacles };
  const spot = placeMapCard(input);
  assert.equal(obstacles.some((o) => meets(spot, o)), false);
  assert.ok(spot.x >= 0 && spot.y >= 0 && spot.x + 200 <= 1000 && spot.y + 100 <= 600);
  assert.deepEqual(placeMapCard(input), spot);
});

test("without a free place a map card covers what matters least and stays on the screen", () => {
  const small = { width: 300, height: 200, viewportWidth: 320, viewportHeight: 440 };
  const spot = placeMapCard({ ...small, anchor: { left: 150, top: 215, right: 170, bottom: 225 }, preferred: "left", obstacles: [box(0, 0, 320, 210, 9000), box(0, 230, 320, 440, 100)] });
  assert.ok(spot.y >= 210, `covers the heavy half: ${spot.y}`);
  assert.ok(spot.x >= 10 && spot.y + 200 <= 430);
});

const lane = (a: string, b: string, points: [number, number][], width: number) =>
  ({ a, b, key: `${a}|${b}`, d: "", points, width, papers: width, domains: { sensing: width, communication: 0, computing: 0 } });
const text = (l: { papers: number }) => String(l.papers);

test("counts keep clear of dots, logos and each other", () => {
  const nodes: RoadNode[] = [{ id: "own", x: 0, y: 0, r: 3 }, { id: "p", x: 200, y: 0, r: 3 }, { id: "q", x: 200, y: 12, r: 3 }];
  const lanes = [lane("own", "p", [[0, 0], [200, 0]], 100), lane("own", "q", [[0, 0], [200, 12]], 50)];
  const blocked = [{ left: 170, top: -10, right: 195, bottom: 5 }];
  const labels = countLabels(lanes, new Set(["own"]), nodes, text, blocked);
  assert.deepEqual(labels.map((l) => l.label), ["100", "50"]);
  assert.ok(labels[0].x + 10.5 <= 170, "clear of the logo");
  assert.ok(Math.abs(labels[0].x - labels[1].x) >= 17 || Math.abs(labels[0].y - labels[1].y) >= 14, "clear of each other");
  assert.deepEqual(countLabels([...lanes].reverse(), new Set(["own"]), nodes, text, blocked), labels, "whatever the order given");
});

test("a count without room is left out, and so are counts that end on one dot", () => {
  const nodes: RoadNode[] = [{ id: "own", x: 0, y: 0, r: 3 }, { id: "p", x: 200, y: 0, r: 3 }, { id: "q", x: 202, y: 1, r: 3 }, { id: "far", x: 0, y: 200, r: 3 }];
  const lanes = [lane("own", "p", [[0, 0], [200, 0]], 100), lane("own", "q", [[0, 0], [202, 1]], 50), lane("far", "own", [[0, 200], [0, 0]], 7)];
  assert.deepEqual(countLabels(lanes, new Set(["own"]), nodes, text).map((l) => l.label), ["7"]);
  assert.deepEqual(countLabels(lanes, new Set(["own"]), nodes, text, [{ left: -50, top: 50, right: 50, bottom: 220 }]), []);
});
