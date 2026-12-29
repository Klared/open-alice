import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { SHARD_IDS, fieldTotals, paperCountsForSubfield, parseShardManifest, shardCount } from "../src/lib/shards.ts";
import type { PaperCounts } from "../src/types/index.ts";

const DATA = new URL("../public/data/", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, DATA), "utf8"));
const shipped = () => read("shards/manifest.json");
const place = (total: number) => ({ total, by_country: { SE: total }, by_institution: { KTH: total } });
/** The shipped file with small made-up totals. */
function withCounts() {
  const m = shipped();
  const photonics = m.fields.find((f: { id: string }) => f.id === "photonics");
  photonics.status = "counts_only";
  photonics.counts = { works: { all: place(5), last10: place(3), last5: place(2) }, authorships: 9, researchers: 4,
    profiles: { min_works: 4, all: place(3), last10: place(2), last5: place(1) }, current_year: 2026 };
  Object.assign(m.fields.find((f: { id: string }) => f.id === "nanofabrication"), { status: "unavailable", counts: null });
  m.institutions = { KTH: "SE", Lund: "SE" };
  m.overlap = { works_total: 7, works_by_field_combination: { photonics: 3, "photonics+quantum": 2, quantum: 2 } };
  return m;
}

test("the shipped manifest keeps the contract", () => {
  const m = parseShardManifest(shipped());
  assert.deepEqual(m.fields.map((f) => f.id), [...SHARD_IDS]);
  assert.deepEqual(m.fields[0].subfields.map((s) => s.id).sort(), ["communication", "computing", "sensing"]);
  assert.equal(m.fields[0].status, "available");
  assert.equal(m.prototypes.order.length, 8);
});

test("lithography and etching stay one category, and no third level is invented", () => {
  const m = parseShardManifest(shipped());
  const nano = m.fields.find((f) => f.id === "nanofabrication")!;
  assert.deepEqual(nano.subfields.map((s) => s.id), [
    "nanofabrication.deposition_growth",
    "nanofabrication.patterning_transfer",
    "nanofabrication.characterization_metrology",
    "nanofabrication.integration_packaging",
  ]);
  for (const f of m.fields) for (const s of f.subfields) assert.equal(s.children, undefined);
});

test("the shipped manifest has no scores, people or papers", () => {
  const text = JSON.stringify(shipped());
  assert.doesNotMatch(text, /openalex\.org|"cosine"|"threshold"|"name":"[^"]*@/);
});

test("a manifest that breaks the contract is refused", () => {
  const broken: [string, (m: ReturnType<typeof withCounts>) => void, RegExp][] = [
    ["schema", (m) => (m.schema_version = 2), /schema version/],
    ["order", (m) => m.prototypes.order.reverse(), /order of the prototype vectors/],
    ["checksum", (m) => (m.prototypes.vectors_sha256 = "abc"), /checksums/],
    ["unknown field", (m) => (m.fields[1].id = "biology"), /fields/],
    ["repeated subfield", (m) => (m.fields[1].subfields[1].id = m.fields[1].subfields[0].id), /twice/],
    ["missing counts", (m) => (m.fields[1].counts = null), /promises counts/],
    ["place above total", (m) => (m.fields[1].counts.works.all.by_country.SE = 6), /not a valid count/],
    ["people above authorships", (m) => (m.fields[1].counts.researchers = 10), /more researchers/],
    ["two homes", (m) => (m.fields[1].counts.profiles.all.by_institution.Lund = 1), /home institution/],
    ["no countries", (m) => (m.institutions = null), /no countries/],
    ["institution without a country", (m) => delete m.institutions.KTH, /KTH has no country/],
    ["wrong country", (m) => (m.institutions.KTH = "DK"), /do not add up to their countries/],
    ["profiles above people", (m) => (m.fields[1].counts.researchers = 2), /more profiles/],
    ["overlap", (m) => (m.overlap.works_total = 8), /add up/],
  ];
  parseShardManifest(withCounts());
  for (const [name, breakIt, message] of broken) {
    const m = withCounts();
    breakIt(m);
    assert.throws(() => parseShardManifest(m), message, name);
  }
});

test("papers of a field follow place and period, and unknown is not zero", () => {
  const m = parseShardManifest(withCounts());
  const photonics = m.fields.find((f) => f.id === "photonics");
  assert.equal(shardCount("works", photonics, "all"), 5);
  assert.equal(shardCount("works", photonics, "last5", { country: "SE" }), 2);
  assert.equal(shardCount("works", photonics, "all", { institution: "Lund" }), 0);
  assert.equal(shardCount("profiles", photonics, "last10", { country: "SE" }), 2);
  assert.equal(shardCount("works", m.fields.find((f) => f.id === "nanofabrication"), "all"), null);
});

test("subfield paper counts are the distinct counts of that subfield", () => {
  const counts = read("paper_counts_geo.json") as PaperCounts;
  const sensing = paperCountsForSubfield(counts, "sensing")!;
  assert.equal(sensing.by_country.SE, counts.domain_by_country.SE.sensing);
  assert.equal(sensing.last5!.by_institution.KTH, counts.last5!.domain_by_institution.KTH.sensing);
  assert.equal(paperCountsForSubfield(counts, null), counts);
});

test("researchers are unique, and papers shared by researchers are one paper", () => {
  const people = read("people_viz.json").people as { id: string; merged_from?: string[] }[];
  const ids = new Set(people.map((p) => p.id));
  assert.equal(ids.size, people.length);
  for (const p of people) for (const old of p.merged_from ?? []) assert.ok(old === p.id || !ids.has(old), `${old} is also a researcher of its own`);

  assert.ok(existsSync(new URL("person_papers/", DATA)));
  const works = new Set<number>();
  let authorships = 0;
  for (const file of readdirSync(new URL("person_papers/", DATA))) {
    for (const [id, rows] of Object.entries(read(`person_papers/${file}`) as Record<string, [number][]>)) {
      assert.ok(ids.has(id), `${id} has papers but no profile`);
      const own = new Set(rows.map((r) => r[0]));
      assert.equal(own.size, rows.length, `${id} lists a paper twice`);
      authorships += rows.length;
      for (const wid of own) works.add(wid);
    }
  }
  assert.ok(works.size < authorships);
});

/** Photonics with 5 papers: 2 in one subfield, 1 in two, 1 in none and 1 with only a title. */
function withSubfields() {
  const m = withCounts();
  const [photonics, ids] = [m.fields[1], m.fields[1].subfields.map((s: { id: string }) => s.id)];
  const part = (n: number) => ({ works: { all: place(n), last10: place(0), last5: place(0) }, profiles: { all: place(n && 1), last10: place(0), last5: place(0) } });
  photonics.counts.works_by_subfields = { none: 1, one: 2, several: 1, title_only: 1 };
  photonics.counts.subfields = { [ids[0]]: part(2), [ids[1]]: part(2), [ids[2]]: part(0), [ids[3]]: part(0) };
  return { m, photonics, ids };
}

test("subfields overlap, and never outgrow their field", () => {
  const { m, ids } = withSubfields();
  const field = parseShardManifest(m).fields[1];
  assert.equal(shardCount("works", field, "all", {}, ids[0]), 2);
  assert.equal(shardCount("works", field, "all", {}, "photonics.unknown"), null);
  const totals = fieldTotals(m, "photonics", "all", ids[1])!;
  assert.deepEqual([totals.niche, totals.papers.total, totals.niches.length], [ids[1], 2, 4]);
  assert.equal(fieldTotals(m, "photonics", "all")!.papers.total, 5);

  const broken: [(x: ReturnType<typeof withSubfields>) => void, RegExp][] = [
    [(x) => (x.m.membership = null), /without a membership policy/],
    [(x) => delete x.m.membership.subfields[x.ids[0]], /does not cover/],
    [(x) => delete x.photonics.counts.subfields[x.ids[3]], /not those of its subfields/],
    [(x) => (x.photonics.counts.works_by_subfields.none = 2), /are not its papers/],
    [(x) => (x.photonics.counts.subfields[x.ids[0]].works.all = place(6)), /more works than its field/],
    [(x) => (x.photonics.counts.subfields[x.ids[0]].works.all = place(1)), /do not hold the papers/],
    [(x) => (x.photonics.counts.subfields[x.ids[0]].profiles.all.by_country.SE = 0), /do not add up to their countries|not a valid/],
  ];
  for (const [breakIt, message] of broken) {
    const x = withSubfields();
    breakIt(x);
    assert.throws(() => parseShardManifest(x.m), message);
  }
});

test("the shipped subfields are provisional, overlap, and count each paper of the field once", () => {
  const m = parseShardManifest(shipped());
  assert.equal(m.membership!.provisional, true);
  assert.equal(m.membership!.prototype_version, m.prototypes.version);
  for (const field of m.fields.slice(1)) {
    const { subfields, works, works_by_subfields: split } = field.counts!;
    const memberships = Object.values(subfields!).reduce((sum, s) => sum + s.works.all.total, 0);
    assert.ok(split!.several > 0 && memberships > split!.one + split!.several, "papers in several subfields");
    assert.ok(split!.none > 0, "papers in no subfield");
    assert.equal(split!.not_scored + split!.no_text + split!.invalid_vector, 0);
    assert.ok(Object.values(subfields!).every((s) => s.works.all.total > 0 && s.works.all.total < works.all.total));
  }
});

test("photonics and nanofabrication ship real totals that the map can place", () => {
  const m = parseShardManifest(shipped());
  const geo = readFileSync(new URL("../src/lib/uniGeo.ts", import.meta.url), "utf8");
  for (const [id, papers] of [["photonics", 35691], ["nanofabrication", 8567]] as const) {
    const totals = fieldTotals(m, id, "all")!;
    const inCorpus = Object.entries(m.overlap!.works_by_field_combination).filter(([k]) => k.split("+").includes(id));
    assert.equal(inCorpus.reduce((sum, [, n]) => sum + n, 0), papers, "the corpus is the one the data repository describes");
    assert.ok(totals.papers.total > 0 && totals.papers.total <= papers);
    for (const name of Object.keys(totals.people.by_institution)) {
      assert.ok(totals.countries.has(name) && (geo.includes(`"${name}":`) || geo.includes(` ${name}:`)), `${name} is not on the map`);
    }
    assert.ok(fieldTotals(m, id, "last5")!.people.total < totals.people.total);
  }
  assert.equal(fieldTotals(m, "quantum", "all"), null);
});
