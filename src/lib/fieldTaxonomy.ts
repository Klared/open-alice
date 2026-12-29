// The Disciplines of Photonics and Nanofabrication: checks taxonomy.json and
// joins it to the researchers. Written by the same export as people.json.
import type { Person, TaxNode, TaxPerson, TaxonomyDataset, TimeWindow } from "../types";
import type { FieldAxes, FieldPeopleFile, FieldTaxonomyFile } from "../types/fieldPeople";
import { papersSince } from "./fieldData.ts";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Returns the file if it was made from the same papers and people as `people`, and its tree counts them; throws otherwise. */
export function parseFieldTaxonomy(json: unknown, people: FieldPeopleFile): FieldTaxonomyFile {
  check(isObject(json), "not an object");
  check(json.schema_version === 1, `unknown schema version ${String(json.schema_version)}`);
  check(json.field === people.field, `the file is of ${String(json.field)}, not of ${people.field}`);
  check(json.works_sha256 === people.works_sha256, "the tree was made from other papers than the researchers");
  check(isObject(json.coverage) && isObject(json.taxonomy) && isObject(json.people), "incomplete file");
  const file = json as unknown as FieldTaxonomyFile;
  check(Object.keys(file.people).length === people.people.length, "the tree has other researchers than the field");
  const counts = new Map<string, number>();
  for (const { id } of people.people) {
    const record = file.people[id];
    check(record && Array.isArray(record.tax_path) && Array.isArray(record.tax_levels) && isObject(record.in_subfields), `${id} has no place in the tree`);
    record.tax_path.forEach((_, i) => {
      const key = record.tax_path.slice(0, i + 1).join("›");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  }
  let nodes = 0;
  const visit = (node: TaxNode, path: string[]) => {
    for (const child of node.children ?? []) {
      const own = [...path, child.name];
      check(child.count === counts.get(own.join("›")), `${own.join(" / ")} does not count its researchers`);
      nodes++;
      visit(child, own);
    }
  };
  visit(file.taxonomy, []);
  check(nodes === counts.size, "a researcher is in a branch the tree lacks");
  return file;
}

/** The researchers with their place in the tree. Those without one stay out of it: they are counted, never guessed. */
export function withDisciplines(file: FieldTaxonomyFile, people: Person[]): TaxonomyDataset & { unplaced: Person[] } {
  const none = { computing: 0, communication: 0, sensing: 0, other: 1 };
  const placed: TaxPerson[] = [];
  const unplaced: Person[] = [];
  for (const person of people) {
    const { tax_path, tax_levels, tax_evidence } = file.people[person.id];
    if (!tax_path.length) unplaced.push(person);
    else
      placed.push({
        ...person,
        tax_path,
        tax_levels,
        tax_evidence,
        // Quantum's three domains do not exist here.
        domain_probs: none,
        domain_top: null,
        domain_confidence: 0,
        domain_evidence: 0,
        domain_probs_specter: none,
        domain_top_specter: null,
        domain_confidence_specter: 0,
        domain_evidence_specter: 0,
      });
  }
  return { taxonomy: file.taxonomy, people: placed, unplaced };
}

/** The key of the papers that are in no subfield. */
export const NO_SUBFIELD = "none";

/**
 * How a block is divided: the part of the period's papers in each subfield,
 * where a paper in several is split evenly, and the part in none. With a
 * subfield picked the block holds only its papers, so it has one colour.
 */
export function subfieldShares(person: Person, file: FieldTaxonomyFile, axes: FieldAxes, window: TimeWindow, cutoff: number, niche: string | null): Record<string, number> {
  if (niche) return { [niche]: 1 };
  const papers = papersSince(person, cutoff);
  const assigned = person.fieldMix && papers ? Math.min(1, file.people[person.id].in_subfields[window] / papers) : 0;
  const shares: Record<string, number> = Object.fromEntries(axes.subfields.map((s, i) => [s.id, (person.fieldMix?.[i] ?? 0) * assigned]));
  shares[NO_SUBFIELD] = 1 - assigned;
  return shares;
}

/** The papers a block stands for: those of the period, and of the picked subfield. */
export const blockPapers = (person: Person, window: TimeWindow, cutoff: number, niche: string | null): number =>
  niche ? (person.fieldRecord?.subfields[niche]?.papers[window] ?? 0) : papersSince(person, cutoff);
