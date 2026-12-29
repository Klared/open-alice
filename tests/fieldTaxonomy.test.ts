import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { NAMED_FIELDS, fieldCutoff } from "../src/lib/fieldData.ts";
import { inSubfield, toPerson } from "../src/lib/fieldPeople.ts";
import { NO_SUBFIELD, blockPapers, parseFieldTaxonomy, subfieldShares, withDisciplines } from "../src/lib/fieldTaxonomy.ts";
import { filterByTimeWindow } from "../src/lib/people.ts";
import { fieldAxes, parseShardManifest, shardCount, type ShardWindow } from "../src/lib/shards.ts";
import type { FieldPeopleFile, FieldPerson, FieldTaxonomyFile } from "../src/types/fieldPeople.ts";

const DATA = new URL("../public/data/", import.meta.url);
const manifest = parseShardManifest(JSON.parse(readFileSync(new URL("shards/manifest.json", DATA), "utf8")));
const AXES = fieldAxes(manifest, "photonics")!;
const [FIRST, SECOND] = AXES.subfields.map((s) => s.id);

/** Invented: six papers, two of them since 2017; three are in a subfield, one of those since 2017. */
const record = (n: number) =>
  ({
    id: `https://openalex.org/A${n}`, name: `Invented ${n}`, university: "KTH", country: "SE", topics: [], field_papers: 6, field_h_index: 2,
    last_year: 2020, yearly: { "2010": { papers: 4, citations: 0 }, "2020": { papers: 2, citations: 0 } }, merged_from: [],
    subfields: { [FIRST]: { papers: { all: 3, last10: 1, last5: 0 }, last_year: 2020, affinity: null } },
    mix: { all: [0.75, 0.25, 0, 0], last10: [1, 0, 0, 0], last5: null },
  }) as unknown as FieldPerson;
const people = { field: "photonics", works_sha256: "abc", people: [record(1), record(2), record(3)] } as FieldPeopleFile;
const place = (...tax_path: string[]) => ({ tax_path, tax_levels: [], tax_evidence: tax_path.length ? 6 : 0, in_subfields: { all: 3, last10: 1, last5: 0 } });
const tree = () =>
  ({
    schema_version: 1, field: "photonics", works_sha256: "abc", coverage: { papers: 9, papers_without_topics: 1 },
    taxonomy: { name: "photonics", children: [{ name: "Engineering", level: "macro", count: 2, children: [{ name: "Optics", level: "meso", count: 1 }] }] },
    people: { [record(1).id]: place("Engineering", "Optics"), [record(2).id]: place("Engineering"), [record(3).id]: place() },
  }) as unknown as FieldTaxonomyFile;

test("a tree that does not belong to the researchers is refused", () => {
  assert.equal(parseFieldTaxonomy(tree(), people).field, "photonics");
  const broken: [(f: any) => void, RegExp][] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
    [(f) => (f.schema_version = 2), /schema version/],
    [(f) => (f.field = "nanofabrication"), /not of photonics/],
    [(f) => (f.works_sha256 = "other"), /other papers/],
    [(f) => delete f.people[record(2).id], /other researchers/],
    [(f) => (f.people.X = f.people[record(1).id]) && delete f.people[record(1).id], /has no place/],
    [(f) => (f.taxonomy.children[0].count = 3), /does not count/],
    [(f) => delete f.taxonomy.children[0].children, /lacks/],
  ];
  for (const [breakIt, message] of broken) {
    const f = tree();
    breakIt(f);
    assert.throws(() => parseFieldTaxonomy(f, people), message);
  }
  assert.throws(() => parseFieldTaxonomy("<html>", people), /not an object/);
});

test("someone without topics is counted, not placed", () => {
  const { people: placed, unplaced } = withDisciplines(tree(), people.people.map((r) => toPerson(r, "all")));
  assert.deepEqual([placed.map((p) => p.name), unplaced.map((p) => p.name)], [["Invented 1", "Invented 2"], ["Invented 3"]]);
});

test("a block is divided by the papers of its period, and one subfield fills it", () => {
  const shares = (window: ShardWindow, cutoff: number, niche: string | null = null) => subfieldShares(toPerson(record(1), window), tree(), AXES, window, cutoff, niche);
  const all = shares("all", 0);
  assert.deepEqual([all[FIRST], all[SECOND], all[NO_SUBFIELD]], [0.375, 0.125, 0.5]);
  assert.deepEqual([shares("last10", 2017)[FIRST], shares("last10", 2017)[NO_SUBFIELD]], [0.5, 0.5]);
  assert.equal(shares("last5", 2022)[NO_SUBFIELD], 1);
  assert.deepEqual(shares("all", 0, SECOND), { [SECOND]: 1 });
  const person = toPerson(record(1), "all");
  assert.deepEqual([blockPapers(person, "all", 0, null), blockPapers(person, "last10", 2017, null), blockPapers(person, "last10", 2017, FIRST)], [6, 2, 1]);
});

// The files hold names, so they are not in git.
for (const field of NAMED_FIELDS) {
  const url = new URL(`fields/${field}/taxonomy.json`, DATA);
  test(`${field}: the wheel has everyone the map counts`, { skip: !existsSync(url) }, () => {
    const file = JSON.parse(readFileSync(new URL(`fields/${field}/people.json`, DATA), "utf8")) as FieldPeopleFile;
    const taxonomy = parseFieldTaxonomy(JSON.parse(readFileSync(url, "utf8")), file);
    const shard = manifest.fields.find((f) => f.id === field)!;
    const axes = fieldAxes(manifest, field)!;
    for (const window of ["all", "last10", "last5"] as const) {
      const cutoff = fieldCutoff(window, file.current_year);
      const { people: placed, unplaced } = withDisciplines(taxonomy, file.people.map((r) => toPerson(r, window)));
      assert.equal(unplaced.length, 0);
      const active = filterByTimeWindow(placed, window, file.current_year);
      assert.equal(active.length, shardCount("profiles", shard, window));
      for (const p of active) {
        const sum = Object.values(subfieldShares(p, taxonomy, axes, window, cutoff, null)).reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(sum - 1) < 1e-5 && blockPapers(p, window, cutoff, null) > 0, p.id);
      }
      for (const { id } of axes.subfields) {
        const inside = active.filter((p) => inSubfield(p, id, cutoff));
        assert.equal(inside.length, shardCount("profiles", shard, window, {}, id));
        assert.ok(inside.every((p) => blockPapers(p, window, cutoff, id) > 0));
      }
    }
  });
}
