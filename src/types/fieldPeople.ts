import type { TaxLevel, TaxNode } from "./index";

// Named researchers of Photonics and Nanofabrication, written by
// open-alice-data/pipeline/export_field_people.py to
// public/data/fields/<field>/. The files hold names, so they are git-ignored
// and stay local; without them the app falls back to the shard totals.
// null always means "not known", never zero.

export type WindowKey = "all" | "last5" | "last10";

/** What a researcher has in one subfield. */
export interface FieldSubfieldStats {
  /** Their papers in this subfield, by publication year. */
  papers: Record<WindowKey, number>;
  /** Year of the last paper of this subfield naming them and their university. They count in a period when it reaches the cutoff, exactly as in the shard totals. */
  last_year: number | null;
  /** Mean cosine to the subfield prototype over their scored papers with an abstract. A similarity, not a probability. */
  affinity: number | null;
}

export interface FieldPerson {
  /** Canonical OpenAlex author URL. */
  id: string;
  name: string;
  orcid: string | null;
  /** The university label used by the maps and the shard totals. */
  university: string;
  institution: string;
  country: string | null;
  topic: string | null;
  topics: string[];
  /** Distinct papers of the field. */
  field_papers: number;
  /** All works on their OpenAlex profile. */
  total_papers: number | null;
  /** field_papers / total_papers. */
  field_share: number | null;
  /** Tourist (-1) to Resident (+1); null when total_papers is. */
  x: number | null;
  /** Thinker (-1) to Builder (+1); null when their texts hold no evidence. */
  y: number | null;
  x_raw: number | null;
  y_raw: number | null;
  confidence: number;
  /** h-index over their papers of the field. */
  field_h_index: number;
  global_h_index: number | null;
  first_year: number | null;
  /** Year of the last paper of the field naming them and their university. */
  last_year: number | null;
  yearly: Record<string, { papers: number; citations: number }>;
  /** Keyed by subfield ID. Every subfield of the field is present. */
  subfields: Record<string, FieldSubfieldStats>;
  /** Position between the subfields, in `subfield_order`, summing to 1. Each assigned paper weighs 1, split evenly over its subfields. null when no paper of the period is in a subfield. */
  mix: Record<WindowKey, number[] | null>;
  merged_from: string[];
  /** The same person is in the Quantum data. */
  in_quantum: boolean;
  current_institution: { id: string; name: string; country: string | null; type: string | null } | null;
}

export interface FieldPeopleFile {
  schema_version: 1;
  field: "photonics" | "nanofabrication";
  generated_utc: string;
  source: { repo: string; commit: string | null };
  works_sha256: string;
  scores_sha256: string;
  membership: { policy: string; version: string; provisional: boolean; prototype_version: string };
  current_year: number;
  min_works: number;
  subfield_order: string[];
  /** How many people have each optional value. */
  coverage: Record<string, number>;
  people: FieldPerson[];
}

/** Where a researcher is in the tree of OpenAlex fields, subfields and topics. Not derived from the subfields of the field, nor they from it. */
export interface FieldTaxRecord {
  /** Field, subfield and topic; shorter when a branch had too few people, [] when their papers have no topics. */
  tax_path: string[];
  tax_levels: { name: string; level: TaxLevel; share: number }[];
  /** Their papers with at least one topic. */
  tax_evidence: number;
  /** Their papers that are in at least one subfield of the field. */
  in_subfields: Record<WindowKey, number>;
}

/** taxonomy.json, made in the same run as people.json. */
export interface FieldTaxonomyFile {
  schema_version: 1;
  field: "photonics" | "nanofabrication";
  works_sha256: string;
  coverage: { papers: number; papers_without_topics: number } & Record<string, unknown>;
  taxonomy: TaxNode;
  /** By canonical ID: exactly the people of people.json. */
  people: Record<string, FieldTaxRecord>;
}

/** person_papers/NN.json, NN = OpenAlex author number mod 64: person ID -> rows sorted by year, then work. */
export type FieldPaperRow = [
  work: number,
  year: number,
  citations: number,
  authors: number,
  /** Positions in `subfield_order`; [] when in none. */
  subfields: number[],
  title: string,
  /** Without https://doi.org/; "" when unknown. */
  doi: string,
  /** False when only a title was available, so the paper was never assigned. */
  hasAbstract: boolean,
  /** Position on the field's UMAP, per mille; -1 when it has none, absent in files built before it. */
  ux?: number,
  uy?: number,
];
export type FieldPaperShard = Record<string, FieldPaperRow[]>;
// collaborations.json has the shape of the Quantum `Collaborations`.

/** What a view needs to draw the subfields of a field other than Quantum. */
export interface FieldAxes {
  id: "photonics" | "nanofabrication";
  name: string;
  /** In `subfield_order`, which is also the order of `Person.fieldMix`. */
  subfields: { id: string; name: string; colour: string }[];
}
