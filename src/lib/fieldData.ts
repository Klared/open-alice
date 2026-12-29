// Checks and rules for the named researchers of Photonics and Nanofabrication.
// The files are described in src/types/fieldPeople.ts.
import type { MapMode, Person, TimeWindow } from "../types";
import type { FieldPeopleFile } from "../types/fieldPeople";
import type { ShardId, ShardManifest } from "./shards";
import { timeWindowCutoff } from "./people.ts";

export type NamedField = Exclude<ShardId, "quantum">;
export const NAMED_FIELDS: readonly NamedField[] = ["photonics", "nanofabrication"];

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(`Field researchers: ${message}`);
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";

/** Returns the file if it belongs to this field and this manifest, and throws otherwise: a wrong file must not be half used. */
export function parseFieldPeople(json: unknown, field: NamedField, manifest: ShardManifest): FieldPeopleFile {
  check(isObject(json), "not an object");
  check(json.schema_version === 1, `unknown schema version ${String(json.schema_version)}`);
  check(json.field === field, `the file is of ${String(json.field)}, not of ${field}`);
  const order = manifest.fields.find((f) => f.id === field)?.subfields.map((s) => s.id) ?? [];
  const given = json.subfield_order;
  check(
    Array.isArray(given) && given.length === order.length && order.every((id, i) => id === given[i]),
    "the subfields are not those of the manifest, in its order",
  );
  check(
    isObject(json.membership) && manifest.membership && json.membership.version === manifest.membership.version,
    "the subfields were assigned with another version of the rule than the manifest",
  );
  check(Number.isInteger(json.current_year), "no current year");
  check(Array.isArray(json.people), "no people");
  const seen = new Set<string>();
  for (const p of json.people as unknown[]) {
    check(isObject(p) && isText(p.id) && isText(p.name), "someone has no ID or name");
    check(!seen.has(p.id), `${p.id} appears twice`);
    seen.add(p.id);
    check(isText(p.university) && manifest.institutions?.[p.university], `${p.id} is at a university the map does not know`);
    const { subfields, mix } = p;
    check(isObject(subfields) && order.every((id) => isObject(subfields[id])), `${p.id} lacks a subfield`);
    check(
      isObject(mix) && ["all", "last10", "last5"].every((w) => mix[w] === null || (Array.isArray(mix[w]) && (mix[w] as unknown[]).length === order.length)),
      `${p.id} has a mix that does not fit the subfields`,
    );
  }
  return json as unknown as FieldPeopleFile;
}

/** The first year of a period, counted from the year the data was made in. 0 for all years. */
export function fieldCutoff(window: TimeWindow, currentYear: number): number {
  return window === "all" ? 0 : timeWindowCutoff(window, currentYear);
}

/** Which view a field other than Quantum shows: it has no data for Disciplines, and its map stops at countries. */
export function fieldViewFor(mode: MapMode, broadScope: boolean): MapMode {
  if (mode !== "taxonomy" && mode !== "geo") return mode;
  return broadScope ? "geo" : "domains";
}

const yearlySum = (p: Person, key: "papers" | "citations", cutoff: number) =>
  Object.entries(p.yearly ?? {}).reduce((sum, [year, v]) => (Number(year) >= cutoff ? sum + v[key] : sum), 0);

/** Papers of the field from `cutoff` on; 0 means all, including those without a year. */
export const papersSince = (p: Person, cutoff: number) => (cutoff ? yearlySum(p, "papers", cutoff) : p.quantum_papers);
/** Citations of the papers published from `cutoff` on. */
export const citationsSince = (p: Person, cutoff: number) => yearlySum(p, "citations", cutoff);

export type FieldSortKey = "name" | "university" | "papers" | "citations" | "h_index" | "last_year";

function sortValue(p: Person, key: FieldSortKey, cutoff: number): string | number | null {
  switch (key) {
    case "name":
      return p.name;
    case "university":
      return p.university;
    case "papers":
      return papersSince(p, cutoff);
    case "citations":
      return citationsSince(p, cutoff);
    case "h_index":
      return p.quantum_h_index;
    case "last_year":
      return p.last_year;
  }
}

/** Sorts the list of a field. What is not known comes last in both directions, and equals are ordered by name. */
export function sortFieldPeople(people: Person[], key: FieldSortKey, dir: "asc" | "desc", cutoff: number): Person[] {
  const sign = dir === "asc" ? 1 : -1;
  return people
    .map((p) => ({ p, v: sortValue(p, key, cutoff) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return Number(a.v === null) - Number(b.v === null) || a.p.name.localeCompare(b.p.name);
      const order = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v));
      return sign * order || a.p.name.localeCompare(b.p.name);
    })
    .map(({ p }) => p);
}
