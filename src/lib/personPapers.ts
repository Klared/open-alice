// Per-person paper lists for the 3D paper explorer. Produced by
// open-alice-data/pipeline/build_person_papers.py, sharded by OpenAlex author
// number so opening one person fetches a single ~0.4 MB file.

import type { FieldPaperRow, FieldPaperShard } from "../types/fieldPeople";

export const PERSON_PAPER_SHARDS = 64; // keep in sync with build_person_papers.py

export interface PersonPaper {
  /** OpenAlex work number (W123 -> 123). */
  wid: number;
  year: number;
  citations: number;
  /** Total author count on the paper (so coauthors = authors - 1). */
  authors: number;
  /** Triangle position: shares summing to 1. */
  sensing: number;
  communication: number;
  computing: number;
  title: string;
  /** Bare DOI (no https://doi.org/ prefix); empty when OpenAlex has none. */
  doi: string;
  /** Position on the global UMAP of work embeddings, each 0..1; null for shards built without it. */
  ux: number | null;
  uy: number | null;
  /** Field-weighted citation impact from OpenAlex; null when unknown (shards built before it, or no value). */
  fwci: number | null;
}

// ux/uy are per-mille ints (0..1000, -1 = none) and absent from shards built before the UMAP view.
export type Row = [number, number, number, number, number, number, number, string, string, number?, number?, number?];
type Shard = Record<string, Row[]>;

const fileCache = new Map<string, Promise<unknown>>();

function shardOf(personId: string): number {
  const n = Number(personId.split("/A")[1]);
  return Number.isFinite(n) ? n % PERSON_PAPER_SHARDS : 0;
}

/** One file of papers; `dir` is the folder of a field other than Quantum. */
function loadShard<T = Shard>(shard: number, dir = ""): Promise<T> {
  const path = `${dir}person_papers/${String(shard).padStart(2, "0")}.json`;
  let p = fileCache.get(path);
  if (!p) {
    p = fetch(`data/${path}`).then((res) => {
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      return res.json();
    });
    // Don't cache failures — a retry should refetch.
    p.catch(() => fileCache.delete(path));
    fileCache.set(path, p);
  }
  return p as Promise<T>;
}

/** Per-person raw rows for everyone, merged across all shards (~23 MB; fetched once, then cached). */
let allRows: Promise<Map<string, Row[]>> | null = null;
export function loadAllPersonRows(): Promise<Map<string, Row[]>> {
  if (!allRows) {
    allRows = Promise.all(Array.from({ length: PERSON_PAPER_SHARDS }, (_, i) => loadShard(i))).then((shards) => {
      const m = new Map<string, Row[]>();
      for (const sh of shards) for (const [id, rows] of Object.entries(sh)) m.set(id, rows);
      return m;
    });
    allRows.catch(() => (allRows = null)); // a failed attempt may be retried
  }
  return allRows;
}

/** Mean domain split of the rows published in or after `fromYear`, or null when there are none. */
export function sharesSince(rows: Row[], fromYear: number): { s: number; cm: number; cp: number } | null {
  let n = 0;
  let s = 0;
  let cm = 0;
  let cp = 0;
  for (const r of rows) {
    if (r[1] < fromYear) continue;
    n++;
    s += r[4];
    cm += r[5];
    cp += r[6];
  }
  const sum = s + cm + cp;
  return n && sum > 0 ? { s: s / sum, cm: cm / sum, cp: cp / sum } : null;
}

export async function fetchPersonPapers(personId: string): Promise<PersonPaper[]> {
  const shard = await loadShard(shardOf(personId));
  return (shard[personId] ?? []).map(([wid, year, citations, authors, s, cm, cp, title, doi, ux, uy, fwci]) => ({
    wid,
    year,
    citations,
    authors,
    sensing: s / 1000,
    communication: cm / 1000,
    computing: cp / 1000,
    title,
    doi,
    ux: ux != null && ux >= 0 ? ux / 1000 : null,
    uy: uy != null && uy >= 0 ? uy / 1000 : null,
    fwci: fwci != null && fwci >= 0 ? fwci : null,
  }));
}

/** A paper of a field other than Quantum. It has no shares and no topic position. */
export interface FieldPaper {
  wid: number;
  /** 0 when unknown. */
  year: number;
  citations: number;
  authors: number;
  /** Positions in the field's subfield order; empty when it is in none. */
  subfields: number[];
  title: string;
  doi: string;
  /** False when only its title was available, so it was never assigned. */
  hasAbstract: boolean;
}

/** Newest first; within a year the most cited first. */
export function fieldPapersOf(rows: FieldPaperRow[]): FieldPaper[] {
  return rows
    .map(([wid, year, citations, authors, subfields, title, doi, hasAbstract]) => ({ wid, year, citations, authors, subfields, title, doi, hasAbstract }))
    .sort((a, b) => b.year - a.year || b.citations - a.citations || a.wid - b.wid);
}

export async function fetchFieldPapers(field: string, personId: string): Promise<FieldPaper[]> {
  const shard = await loadShard<FieldPaperShard>(shardOf(personId), `fields/${field}/`);
  return fieldPapersOf(shard[personId] ?? []);
}

/** A subfield's position, or "none" for the papers that are in no subfield. */
export type PaperPick = number | "none";
export const isPicked = (p: FieldPaper, pick: PaperPick) => (pick === "none" ? p.subfields.length === 0 : p.subfields.includes(pick));

/** True when the paper has a UMAP position (the Topics view can place it). */
export const hasUmap = (p: PersonPaper): p is PersonPaper & { ux: number; uy: number } => p.ux != null && p.uy != null;

export const openAlexWorkUrl = (wid: number) => `https://openalex.org/W${wid}`;
export const doiUrl = (doi: string) => `https://doi.org/${encodeURI(doi)}`;
