import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { NAMED_FIELDS, citationsSince, fieldCutoff, fieldViewFor, papersSince, parseFieldPeople, yearsOf } from "../src/lib/fieldData.ts";
import { inSubfield, toPerson } from "../src/lib/fieldPeople.ts";
import { filterByTimeWindow } from "../src/lib/people.ts";
import { fieldPapersOf, hasUmap, type PersonPaper } from "../src/lib/personPapers.ts";
import { domainTint, NO_SUBFIELD_COLOUR, subfieldTint } from "../src/lib/paperTint.ts";
import { DOMAIN_COLORS_VIVID } from "../src/lib/ternary.ts";
import { fieldAxes, parseShardManifest, shardCount, type ShardWindow } from "../src/lib/shards.ts";
import type { FieldPaperRow, FieldPeopleFile, FieldPerson } from "../src/types/fieldPeople.ts";

const DATA = new URL("../public/data/", import.meta.url);
const manifest = parseShardManifest(JSON.parse(readFileSync(new URL("shards/manifest.json", DATA), "utf8")));
const ORDER = manifest.fields[1].subfields.map((s) => s.id);
const NONE = { papers: { all: 0, last10: 0, last5: 0 }, last_year: null, affinity: null };

/** An invented researcher; `last` gives the last year of the subfields they are in. */
function person(n: number, name: string, last: (number | null)[], more: Partial<FieldPerson> = {}): FieldPerson {
  const subfields = Object.fromEntries(
    ORDER.map((id, i) => [id, last[i] == null ? NONE : { papers: { all: 2, last10: 1, last5: 0 }, last_year: last[i]!, affinity: 0.5 }]),
  );
  return {
    id: `https://openalex.org/A${n}`, name, orcid: null, university: "KTH", institution: "KTH", country: "SE", topic: null, topics: [],
    field_papers: 6, total_papers: null, field_share: null, x: null, y: null, x_raw: null, y_raw: null, confidence: 0.5, field_h_index: 2,
    global_h_index: null, first_year: 2010, last_year: 2024, yearly: { "2010": { papers: 4, citations: 30 }, "2024": { papers: 2, citations: 5 } },
    subfields, mix: { all: last.some((y) => y != null) ? [0.5, 0.5, 0, 0] : null, last10: null, last5: null },
    merged_from: [], in_quantum: false, current_institution: null, ...more,
  };
}
const ANNA = person(1, "Anna Invented", [2024, 2016, null, null]);
const BO = person(2, "Bo Imagined", [null, null, null, null], { last_year: null, field_papers: 9, field_h_index: 7 });
const CIA = person(3, "Cia Madeup", [2016, 2022, null, 2010], { last_year: 2022 });

const file = (people: FieldPerson[] = [ANNA, BO, CIA]) =>
  structuredClone({
    schema_version: 1, field: "photonics", current_year: 2026, min_works: 4, subfield_order: ORDER,
    membership: { ...manifest.membership!, subfields: undefined }, people,
  }) as unknown as FieldPeopleFile;

test("a file that does not fit its field or manifest is refused", () => {
  assert.equal(parseFieldPeople(file(), "photonics", manifest).people.length, 3);
  const broken: [string, (f: any) => void, RegExp][] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
    ["schema", (f) => (f.schema_version = 2), /schema version/],
    ["another field", (f) => (f.field = "nanofabrication"), /not of photonics/],
    ["order", (f) => f.subfield_order.reverse(), /in its order/],
    ["missing subfield", (f) => f.subfield_order.pop(), /in its order/],
    ["policy version", (f) => (f.membership.version = "0.9.0"), /another version/],
    ["no policy", (f) => delete f.membership, /another version/],
    ["repeated person", (f) => f.people.push(f.people[0]), /twice/],
    ["unknown place", (f) => (f.people[0].university = "Nowhere"), /does not know/],
    ["person without a subfield", (f) => delete f.people[0].subfields[ORDER[3]], /lacks a subfield/],
    ["short mix", (f) => (f.people[0].mix.all = [1, 0, 0]), /does not fit/],
    ["the app's own page", () => {}, /not an object/],
  ];
  for (const [name, breakIt, message] of broken) {
    const f = file();
    breakIt(f);
    assert.throws(() => parseFieldPeople(name === "the app's own page" ? "<html>" : f, "photonics", manifest), message, name);
  }
});

test("what is not known stays unknown in the views' person", () => {
  const p = toPerson(ANNA, "all");
  assert.deepEqual([p.total_papers, p.global_h_index, p.x, p.y], [null, null, null, null]);
  assert.deepEqual([p.quantum_papers, p.quantum_h_index, p.fieldMix], [6, 2, [0.5, 0.5, 0, 0]]);
  assert.equal(toPerson(ANNA, "last5").fieldMix, null);
});

test("periods count from the year of the data, not from the clock", () => {
  assert.deepEqual([fieldCutoff("all", 2020), fieldCutoff("last5", 2020), fieldCutoff("last10", 2020)], [0, 2016, 2011]);
  const people = [ANNA, BO, CIA].map((p) => toPerson(p, "last5"));
  assert.deepEqual(filterByTimeWindow(people, "last5", 2028).map((p) => p.name), ["Anna Invented"]);
  assert.equal(filterByTimeWindow(people, "last5", 2026).length, 2, "someone without a last year is in no period");
  assert.equal(filterByTimeWindow(people, "all", 2026).length, 3);
  assert.deepEqual([papersSince(people[0], 0), papersSince(people[0], 2022), citationsSince(people[0], 0), citationsSince(people[0], 2022)], [6, 2, 35, 5]);
});

test("someone can be in several subfields or in none, and is still one person", () => {
  const people = [ANNA, BO, CIA].map((p) => toPerson(p, "all"));
  const inEach = (cutoff: number) => ORDER.map((id) => people.filter((p) => inSubfield(p, id, cutoff)).length);
  assert.deepEqual(inEach(0), [2, 2, 0, 1]);
  assert.deepEqual(inEach(2022), [1, 1, 0, 0]);
  const anywhere = new Set(ORDER.flatMap((id) => people.filter((p) => inSubfield(p, id, 0)).map((p) => p.id)));
  assert.equal(anywhere.size, 2);
});

test("the years of a profile are those of the papers, and unknown without any", () => {
  assert.deepEqual(yearsOf(toPerson(ANNA, "all")), [2010, 2024]);
  assert.deepEqual(yearsOf(toPerson(person(4, "Dan Unreal", [null, null, null, null], { yearly: { "0": { papers: 1, citations: 0 } } }), "all")), [null, null]);
});

test("a field never lands on a map of one university: that opens in Disciplines, as in Quantum", () => {
  assert.equal(fieldViewFor("geo", true), "geo");
  assert.equal(fieldViewFor("geo", false), "taxonomy");
  assert.equal(fieldViewFor("taxonomy", true), "taxonomy");
  for (const view of ["list", "cartesian", "domains", "taxonomy"] as const) assert.equal(fieldViewFor(view, false), view);
});

test("a paper keeps its position and subfields; what the file lacks is unknown, not zero", () => {
  const rows: FieldPaperRow[] = [
    [11, 2019, 3, 2, [0, 2], "Invented both", "10.1/x", true, 0, 1000],
    [12, 2021, 0, 1, [], "Invented neither", "", true, -1, -1],
    [13, 2021, 8, 4, [], "Invented title only", "", false],
  ];
  const papers = fieldPapersOf(rows);
  assert.deepEqual(papers.map((p) => p.wid), [13, 12, 11]);
  assert.deepEqual(papers.map((p) => [p.ux, p.uy]), [[null, null], [null, null], [0, 1]]);
  assert.deepEqual(papers.map(hasUmap), [false, false, true]);

  const axes = fieldAxes(manifest, "photonics")!;
  const tint = subfieldTint(axes);
  assert.deepEqual(tint(papers[2]), [[axes.subfields[0].colour, 0.5], [axes.subfields[2].colour, 0.5]]);
  assert.deepEqual(tint(papers[0]), [[NO_SUBFIELD_COLOUR, 1]]);
  assert.deepEqual(domainTint({ ...papers[0], sensing: 0.2, communication: 0.3, computing: 0.5, fwci: null } as PersonPaper), [
    [DOMAIN_COLORS_VIVID.sensing, 0.2],
    [DOMAIN_COLORS_VIVID.communication, 0.3],
    [DOMAIN_COLORS_VIVID.computing, 0.5],
  ]);
});

test("the subfields of a view come in the order of the data, and Quantum has none", () => {
  const axes = fieldAxes(manifest, "photonics")!;
  assert.deepEqual(axes.subfields.map((s) => s.id), ORDER);
  assert.equal(new Set(axes.subfields.map((s) => s.colour)).size, 4);
  assert.equal(fieldAxes(manifest, "quantum"), null);
});

// The real files are not in git: they name people. Where they exist, they have to agree with the published totals.
for (const id of NAMED_FIELDS) {
  const path = new URL(`fields/${id}/people.json`, DATA);
  test(`${id}: the lists count what the map counts`, { skip: !existsSync(path) && "no researcher data here" }, () => {
    const real = parseFieldPeople(JSON.parse(readFileSync(path, "utf8")), id, manifest);
    const field = manifest.fields.find((f) => f.id === id)!;
    for (const window of ["all", "last10", "last5"] as ShardWindow[]) {
      const cutoff = fieldCutoff(window, real.current_year);
      const active = filterByTimeWindow(real.people.map((p) => toPerson(p, window)), window, real.current_year);
      for (const niche of [null, ...real.subfield_order]) {
        const members = active.filter((p) => !niche || inSubfield(p, niche, cutoff));
        assert.equal(members.length, shardCount("profiles", field, window, {}, niche));
        for (const university of new Set(real.people.map((p) => p.university))) {
          assert.equal(members.filter((p) => p.university === university).length, shardCount("profiles", field, window, { institution: university }, niche), `${university}, ${window}, ${niche}`);
        }
      }
    }
  });
}
