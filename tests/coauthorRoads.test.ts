import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { laneRoutes, layoutRoadNetwork, roadNetwork, samePointPairs, windowedPairs, withFlows, type CoauthorLinks, type RoadNode } from "../src/lib/coauthorRoads.ts";
import { UNI_GEO } from "../src/lib/uniGeo.ts";

const DATA = new URL("../public/data/", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, DATA), "utf8"));
const rows = (read("coauthor_links.json") as CoauthorLinks).universities;
const names = [...new Set(rows.flatMap(([a, b]) => [a, b]))];
// 25 px a degree is close to the overview's scale.
const nodes: RoadNode[] = names.map((id) => ({ id, x: UNI_GEO[id][0] * 13, y: -UNI_GEO[id][1] * 25 }));
const all = windowedPairs(rows, "all");
const near = (p: { x: number; y: number }, q: { x: number; y: number }, d: number) => Math.hypot(p.x - q.x, p.y - q.y) < d;

test("each pair's count is the distinct papers of researchers at both universities, in every period", () => {
  const uniOf = new Map((read("people_viz.json").people as { id: string; university: string }[]).map((p) => [p.id, p.university]));
  const papers = new Map<string, Map<number, number>>(names.map((n) => [n, new Map()]));
  for (const file of readdirSync(new URL("person_papers/", DATA)))
    for (const [id, list] of Object.entries(read(`person_papers/${file}`) as Record<string, number[][]>))
      for (const r of list) papers.get(uniOf.get(id)!)?.set(r[0], r[1]);
  for (const [window, from] of [["all", 0], ["last10", 2017], ["last5", 2022]] as const) {
    const counts = new Map(windowedPairs(rows, window, 2026).map((p) => [`${p.a}|${p.b}`, p.papers]));
    [...names].sort().forEach((a, i, sorted) => {
      for (const b of sorted.slice(i + 1)) {
        let n = 0;
        for (const [wid, year] of papers.get(a)!) if (year >= from && papers.get(b)!.has(wid)) n++;
        assert.equal((counts.get(`${a}|${b}`) ?? 0) + (counts.get(`${b}|${a}`) ?? 0), n, `${a}, ${b}, ${window}`);
      }
    });
  }
});

test("every linked university has its own coordinate entry, and roads end there", () => {
  for (const n of names) assert.ok(UNI_GEO[n], n);
  const at = new Map(nodes.map((n) => [n.id, n]));
  const layout = layoutRoadNetwork(nodes, all);
  for (const lane of laneRoutes(layout, layout.routes, () => 0)) {
    const [first, last] = [lane.points[0], lane.points[lane.points.length - 1]].map(([x, y]) => ({ x, y }));
    // 2 px: universities closer than that share a junction
    assert.ok(near(first, at.get(lane.a)!, 2) && near(last, at.get(lane.b)!, 2), `${lane.a} - ${lane.b}`);
  }
  // a pair has a road, or its universities share a point and it is reported as such
  assert.equal(layout.routes.length + samePointPairs(nodes, all).length, all.length);
});

test("universities given one and the same coordinate are known", () => {
  const same = all.filter((p) => UNI_GEO[p.a].join() === UNI_GEO[p.b].join()).map((p) => `${p.a} | ${p.b}`).sort();
  assert.deepEqual(same, [
    "Aalto University | University of Helsinki",
    "OsloMet – Oslo Metropolitan University | University of Oslo (UiO)",
    "Reykjavík University | University of Iceland",
    "Technical University of Denmark (DTU) | University of Copenhagen",
    "University of Turku | Åbo Akademi University",
  ]);
});

test("a period changes the counts and never moves a road", () => {
  const layout = layoutRoadNetwork(nodes, all);
  const recent = windowedPairs(rows, "last5", 2026);
  const shown = withFlows(layout, recent);
  assert.equal(shown.chains, layout.chains);
  const paths = new Map(layout.routes.map((r) => [`${r.pair.a}|${r.pair.b}`, r.path]));
  const counts = new Map(recent.map((p) => [`${p.a}|${p.b}`, p]));
  assert.ok(shown.routes.length > 0 && shown.routes.length < layout.routes.length);
  for (const { pair, path } of shown.routes) {
    assert.equal(path, paths.get(`${pair.a}|${pair.b}`));
    assert.equal(pair, counts.get(`${pair.a}|${pair.b}`));
  }
});

test("the network is laid out once per map, and again when the map or its pairs differ", () => {
  const nodes: RoadNode[] = [{ id: "a", x: 0, y: 0 }, { id: "b", x: 200, y: 0 }, { id: "c", x: 100, y: 150 }];
  const pair = (a: string, b: string, papers: number) => ({ a, b, papers, domains: { sensing: papers, communication: 0, computing: 0 } });
  const pairs = [pair("a", "b", 5), pair("b", "c", 2)];
  const first = roadNetwork(nodes, pairs);
  assert.deepEqual(first, layoutRoadNetwork(nodes, pairs));
  assert.equal(roadNetwork(nodes.map((n) => ({ ...n })), pairs.map((p) => ({ ...p }))), first);
  assert.notEqual(roadNetwork(nodes.map((n) => ({ ...n, x: n.x + 10 })), pairs), first);
  assert.equal(roadNetwork(nodes, pairs.slice(0, 1)).routes.length, 1);
});
