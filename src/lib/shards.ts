import type { DomainShares, PaperCounts, PaperCountsWindow } from "../types";
import type { FieldAxes } from "../types/fieldPeople";

// The broad fields ("Shards") and their subfields. What a subfield means, its
// ID and its definition come from open-alice-data through data/shards/manifest.json
// (pipeline/export_shards.py). This file only checks that file and adds the
// names and colours of the interface; it must not define categories of its own.

export type ShardId = "quantum" | "photonics" | "nanofabrication";
export const SHARD_IDS: readonly ShardId[] = ["quantum", "photonics", "nanofabrication"];
export const SHARD_LABELS: Record<ShardId, string> = {
  quantum: "Quantum",
  photonics: "Photonics",
  nanofabrication: "Nanofabrication",
};

export interface Subfield {
  id: string;
  name: string;
  definition?: string;
  /** Optional third level. Present only when the data repository defines it. */
  children?: Subfield[];
}

export interface PlaceCounts {
  total: number;
  by_country: Record<string, number>;
  by_institution: Record<string, number>;
}

/** The colour of a field that has no subfield amounts to colour its map by. */
export const SHARD_COLORS: Record<Exclude<ShardId, "quantum">, string> = {
  photonics: "#8b5fb0",
  nanofabrication: "#c2782a",
};

/** Colours of the scored subfields, by ID. One the data repository adds later is grey until it gets its own. */
const NICHE_COLORS: Record<string, string> = {
  "photonics.communication": "#24aa69",
  "photonics.imaging": "#c94f8c",
  "photonics.sensing_metrology": "#407ed2",
  "photonics.materials_processing": "#d8873d",
  "nanofabrication.deposition_growth": "#377cb8",
  "nanofabrication.patterning_transfer": "#8d62ae",
  "nanofabrication.characterization_metrology": "#219684",
  "nanofabrication.integration_packaging": "#c75d88",
};

const nicheColour = (id: string) => NICHE_COLORS[id] ?? "#5f5f58";

/** Totals of one field, without anything about single papers or people. */
export interface ShardCounts {
  /** Distinct papers, by work ID. */
  works: { all: PlaceCounts; last5: PlaceCounts; last10: PlaceCounts };
  /** Author slots on those papers: one person on three papers is three. */
  authorships: number;
  /** Distinct authors, by canonical ID, with at least one of those papers. */
  researchers: number;
  /** The researchers the app would show: at least min_works papers, each at one institution. */
  profiles: { min_works: number; all: PlaceCounts; last5: PlaceCounts; last10: PlaceCounts };
  current_year: number;
  /** How many of the papers are in no subfield, one or several, and why the others were not assigned. */
  works_by_subfields?: Record<string, number>;
  /** Per subfield, the same totals. A paper or researcher can be in several, so they do not add up to the field. */
  subfields?: Record<string, Pick<ShardCounts, "works"> & { profiles: Record<ShardWindow, PlaceCounts> }>;
}

export type ShardWindow = "all" | "last5" | "last10";

/** The rule that put papers in subfields. Made in open-alice-data, shown here, never applied here. */
export interface MembershipPolicy {
  policy: string;
  version: string;
  provisional: boolean;
  rule: string;
  prototype_version: string;
  scores_sha256: string;
  /** `test`: held-out papers, how many carry the tag, how many the cutoff admits, and how many are both. */
  subfields: Record<string, { cutoff: number; test: { papers: number; tagged: number; admitted: number; both: number } }>;
}

/**
 * available: the app has researcher data for the field.
 * counts_only: only totals were exported.
 * unavailable: nothing but the definitions was exported.
 */
export type ShardStatus = "available" | "counts_only" | "unavailable";
/** cosine_similarity: independent scores per paper. Not probabilities and not memberships. */
export type SubfieldBasis = "existing_shares" | "cosine_similarity";

export interface ShardField {
  id: ShardId;
  status: ShardStatus;
  subfield_basis: SubfieldBasis;
  subfields: Subfield[];
  counts: ShardCounts | null;
}

export interface ShardManifest {
  schema_version: 1;
  source: { repo: string; commit: string | null };
  prototypes: {
    version: string;
    config_sha256: string;
    vectors_sha256: string;
    encoder: { model: string; revision: string };
    /** Row order of the prototype vectors; the scores are only valid in this order. */
    order: string[];
  };
  fields: ShardField[];
  membership: MembershipPolicy | null;
  /** The country of every institution in the counts; null when nothing was counted. */
  institutions: Record<string, string> | null;
  overlap: { works_total: number; works_by_field_combination: Record<string, number> } | null;
}

type Json = Record<string, unknown>;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(`Shard manifest: ${message}`);
}
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isSha256 = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

function checkSubfields(list: unknown, where: string, seen: Set<string>): asserts list is Subfield[] {
  check(Array.isArray(list) && list.length > 0, `${where} has no subfields`);
  for (const item of list) {
    check(isObject(item) && isText(item.id) && isText(item.name), `${where} has a subfield without an ID or a name`);
    check(!seen.has(item.id), `subfield ${item.id} appears twice`);
    seen.add(item.id);
    if (item.children !== undefined) checkSubfields(item.children, item.id, seen);
  }
}

function checkPlaces(value: unknown, where: string): asserts value is PlaceCounts {
  check(isObject(value) && isCount(value.total), `${where} has no total`);
  for (const key of ["by_country", "by_institution"]) {
    const places = value[key];
    check(isObject(places), `${where} has no ${key}`);
    for (const [place, n] of Object.entries(places)) {
      // A paper counts once per place, so no place can have more than all of them.
      check(isCount(n) && n <= (value.total as number), `${where}: ${place} is not a valid count`);
    }
  }
}

const WINDOWS: readonly ShardWindow[] = ["all", "last10", "last5"];

function checkPeriods(value: Json, where: string): void {
  for (const kind of ["works", "profiles"] as const) {
    const counts = value[kind];
    check(isObject(counts), `${where} has no ${kind}`);
    for (const window of WINDOWS) checkPlaces(counts[window], `${where} ${kind}, ${window}`);
    const { all, last10, last5 } = counts as unknown as ShardCounts["works"];
    check(last5.total <= last10.total && last10.total <= all.total, `${where} ${kind}: periods do not nest`);
  }
}

/** Subfields overlap, so they need not add up to the field; but none can be larger than it anywhere. */
function checkSubfieldCounts(field: ShardField, membership: unknown): void {
  const { subfields, works_by_subfields: split, works } = field.counts!;
  if (subfields === undefined) return;
  check(isObject(membership) && isText(membership.version) && isObject(membership.subfields), `${field.id} has subfield counts without a membership policy`);
  const ids = field.subfields.map((s) => s.id);
  check(isObject(subfields) && Object.keys(subfields).length === ids.length && ids.every((id) => id in subfields), `${field.id}: the subfield counts are not those of its subfields`);
  check(isObject(split) && Object.values(split).every(isCount), `${field.id} does not say how its papers were assigned`);
  check(Object.values(split).reduce((a, b) => a + b, 0) === works.all.total, `${field.id}: the assigned and unassigned papers are not its papers`);
  let memberships = 0;
  for (const id of ids) {
    check(isObject((membership.subfields as Json)[id]), `the membership policy does not cover ${id}`);
    checkPeriods(subfields[id] as unknown as Json, id);
    memberships += subfields[id].works.all.total;
    for (const kind of ["works", "profiles"] as const) {
      for (const window of WINDOWS) {
        const [part, whole] = [subfields[id][kind][window], field.counts![kind][window]];
        check(part.total <= whole.total, `${id} has more ${kind} than its field`);
        for (const key of ["by_country", "by_institution"] as const) {
          check(Object.entries(part[key]).every(([place, n]) => n <= (whole[key][place] ?? 0)), `${id} has more ${kind} than its field in one place`);
        }
      }
    }
  }
  check(
    split.several > 0 ? memberships >= split.one + 2 * split.several : memberships === split.one,
    `${field.id}: the subfields do not hold the papers assigned to them`,
  );
}

function checkCounts(value: unknown, where: string): asserts value is ShardCounts {
  check(isObject(value), `${where} has no counts`);
  checkPeriods(value, where);
  const profiles = value.profiles as unknown as ShardCounts["profiles"];
  check(isCount(profiles.min_works), `${where} does not say how many papers a researcher needs`);
  const homes = Object.values(profiles.all.by_institution).reduce((a, b) => a + b, 0);
  check(homes === profiles.all.total, `${where}: a researcher has no home institution, or several`);
  check(isCount(value.authorships) && isCount(value.researchers) && isCount(value.current_year), `${where} has incomplete counts`);
  check(value.researchers <= value.authorships, `${where} has more researchers than authorships`);
  check(profiles.all.total <= value.researchers, `${where} has more profiles than researchers`);
}

/** The map adds institutions up to countries, so both have to tell the same story. */
function checkHomes(counts: Pick<ShardCounts, "works"> & { profiles: Record<ShardWindow, PlaceCounts> }, institutions: unknown, where: string): void {
  check(isObject(institutions), `${where} has counts, but no countries for its institutions`);
  for (const window of ["all", "last10", "last5"] as const) {
    for (const name of Object.keys(counts.works[window].by_institution)) check(isText(institutions[name]), `${where}: ${name} has no country`);
    const sums: Record<string, number> = {};
    for (const [name, n] of Object.entries(counts.profiles[window].by_institution)) {
      check(isText(institutions[name]), `${where}: ${name} has no country`);
      sums[institutions[name]] = (sums[institutions[name]] ?? 0) + n;
    }
    const countries = counts.profiles[window].by_country;
    check(
      Object.keys({ ...sums, ...countries }).every((cc) => (sums[cc] ?? 0) === (countries[cc] ?? 0)),
      `${where}, ${window}: the researchers of the institutions do not add up to their countries`,
    );
  }
}

/** Returns the manifest if it keeps the contract, and throws otherwise: a wrong file must not be half used. */
export function parseShardManifest(json: unknown): ShardManifest {
  check(isObject(json), "not an object");
  check(json.schema_version === 1, `unknown schema version ${String(json.schema_version)}`);
  check(isObject(json.source) && isText(json.source.repo), "no source");
  const { prototypes, fields, institutions, overlap } = json;
  check(isObject(prototypes) && isText(prototypes.version), "no prototype version");
  check(isSha256(prototypes.config_sha256) && isSha256(prototypes.vectors_sha256), "missing checksums");
  check(Array.isArray(prototypes.order), "no prototype order");

  check(Array.isArray(fields), "no fields");
  check(
    fields.length === SHARD_IDS.length && SHARD_IDS.every((id) => fields.some((f) => isObject(f) && f.id === id)),
    "the fields are not the ones this app knows",
  );
  const seen = new Set<string>();
  for (const field of fields as Json[]) {
    const id = String(field.id);
    check(["available", "counts_only", "unavailable"].includes(field.status as string), `${id} has an unknown status`);
    check(["existing_shares", "cosine_similarity"].includes(field.subfield_basis as string), `${id} has an unknown basis`);
    checkSubfields(field.subfields, id, seen);
    if (field.counts !== null) {
      checkCounts(field.counts, id);
      checkHomes(field.counts, institutions, id);
      checkSubfieldCounts(field as unknown as ShardField, json.membership);
      for (const [sub, counts] of Object.entries(field.counts.subfields ?? {})) checkHomes(counts, institutions, sub);
    }
    check(field.status !== "counts_only" || field.counts !== null, `${id} promises counts but has none`);
  }
  // The scores are read by position, so the order of the categories is part of the contract.
  const scored = (fields as unknown as ShardField[])
    .filter((f) => f.subfield_basis === "cosine_similarity")
    .flatMap((f) => f.subfields.map((s) => s.id));
  check(
    scored.length === prototypes.order.length && scored.every((id, i) => id === (prototypes.order as unknown[])[i]),
    "the subfields are not in the order of the prototype vectors",
  );
  if (overlap !== null) {
    check(isObject(overlap) && isCount(overlap.works_total) && isObject(overlap.works_by_field_combination), "bad overlap");
    const parts = Object.values(overlap.works_by_field_combination);
    check(parts.every(isCount), "bad overlap count");
    check(parts.reduce((a, b) => a + b, 0) === overlap.works_total, "the overlap does not add up to the distinct papers");
  }
  return json as unknown as ShardManifest;
}

/** The papers or researchers of a field in one place and period, or null when they were not exported. */
export function shardCount(
  kind: "works" | "profiles",
  field: ShardField | undefined,
  window: ShardWindow,
  place: { country?: string; institution?: string } = {},
  niche: string | null = null,
): number | null {
  const source = niche ? field?.counts?.subfields?.[niche] : field?.counts;
  if (!source) return null;
  const counts = source[kind][window];
  if (place.institution) return counts.by_institution[place.institution] ?? 0;
  if (place.country) return counts.by_country[place.country] ?? 0;
  return counts.total;
}

/** What the map and the panel draw a field from when only its totals are published. */
export interface FieldTotals {
  id: Exclude<ShardId, "quantum">;
  people: PlaceCounts;
  papers: PlaceCounts;
  /** Of the full period: the yardstick for a shorter one. */
  allPeople: PlaceCounts;
  allPapers: PlaceCounts;
  countries: Map<string, string>;
  /** What the map shows: the picked subfield, or the whole field. */
  label: string;
  colour: string;
  niche: string | null;
  /** Every subfield with its own totals; empty when none were exported. They overlap. */
  niches: { id: string; label: string; colour: string; people: PlaceCounts; papers: PlaceCounts; test: MembershipPolicy["subfields"][string]["test"] }[];
}

export function fieldTotals(manifest: ShardManifest | null, shard: ShardId, window: ShardWindow, picked: string | null = null): FieldTotals | null {
  const field = manifest?.fields.find((f) => f.id === shard);
  const counts = field?.counts;
  if (shard === "quantum" || !counts || !manifest?.institutions) return null;
  const { subfields } = counts;
  const niches = !subfields
    ? []
    : field.subfields.map(({ id, name }) => ({
        id,
        label: name,
        colour: nicheColour(id),
        people: subfields[id].profiles[window],
        papers: subfields[id].works[window],
        test: manifest.membership!.subfields[id].test,
      }));
  const niche = niches.find((n) => n.id === picked);
  const shown = niche ? subfields![niche.id] : counts;
  return {
    id: shard,
    people: shown.profiles[window],
    papers: shown.works[window],
    allPeople: shown.profiles.all,
    allPapers: shown.works.all,
    countries: new Map(Object.entries(manifest.institutions)),
    label: niche?.label ?? SHARD_LABELS[shard],
    colour: niche?.colour ?? SHARD_COLORS[shard],
    niche: niche?.id ?? null,
    niches,
  };
}

/** The subfields of a field other than Quantum, in the order its data uses. */
export function fieldAxes(manifest: ShardManifest | null, shard: ShardId): FieldAxes | null {
  const field = manifest?.fields.find((f) => f.id === shard);
  if (!field || shard === "quantum") return null;
  return { id: shard, name: SHARD_LABELS[shard], subfields: field.subfields.map(({ id, name }) => ({ id, name, colour: nicheColour(id) })) };
}

function windowForSubfield(counts: PaperCountsWindow, subfield: keyof DomainShares): PaperCountsWindow {
  const pick = (mix: Record<string, DomainShares>) =>
    Object.fromEntries(Object.entries(mix ?? {}).map(([place, slices]) => [place, slices[subfield]]));
  const by_country = pick(counts.domain_by_country);
  return {
    ...counts,
    by_country,
    by_institution: pick(counts.domain_by_institution),
    // No distinct total exists per subfield: like Geo, add up the countries.
    total: Object.values(by_country).reduce((a, b) => a + b, 0),
  };
}

/** The distinct paper counts of one Quantum subfield, in the shape of the full counts. */
export function paperCountsForSubfield(counts: PaperCounts | null, subfield: keyof DomainShares | null): PaperCounts | null {
  if (!counts || !subfield) return counts;
  return {
    ...windowForSubfield(counts, subfield),
    last5: counts.last5 && windowForSubfield(counts.last5, subfield),
    last10: counts.last10 && windowForSubfield(counts.last10, subfield),
  };
}
