import type { PatentLinks, PatentRecord, Person } from "../types";

export function isPatentHolder(p: Person): boolean {
  return (p.total_patents || 0) > 0;
}

/**
 * A patent co-authored by tracked researchers. Title, link and year are absent
 * when none of its inventors carries a record for it.
 */
export interface CoPatent extends Partial<Omit<PatentRecord, "epo_id">> {
  epo_id: string;
  inventors: { id: string; name: string }[];
}

/** person id -> the co-patents they are an inventor of. */
export type CoPatentIndex = Map<string, CoPatent[]>;

/**
 * patent_links.json lists the patents shared by two or more tracked ids. Some
 * of them are one person under two OpenAlex ids, so co-authorship also needs
 * two different names. Details come from any inventor's own record.
 */
export function coPatentIndex(people: Person[], links: PatentLinks | null | undefined): CoPatentIndex {
  const index: CoPatentIndex = new Map();
  if (!links) return index;
  const records = new Map<string, PatentRecord>();
  people.forEach((p) => p.patents?.forEach((r) => records.set(r.epo_id, r)));
  Object.entries(links).forEach(([epoId, inventors]) => {
    if (new Set(inventors.map((i) => i.name)).size < 2) return;
    const coPatent: CoPatent = { ...records.get(epoId), epo_id: epoId, inventors };
    new Set(inventors.map((i) => i.id)).forEach((id) => {
      const own = index.get(id);
      if (own) own.push(coPatent);
      else index.set(id, [coPatent]);
    });
  });
  return index;
}

export interface CoPatentSummary {
  holders: number;
  /** Co-patents with at least one inventor among `people`, each counted once. */
  coPatents: number;
}

export function coPatentSummary(people: Person[], index: CoPatentIndex): CoPatentSummary {
  const holders = people.filter(isPatentHolder);
  const ids = new Set<string>();
  holders.forEach((p) => index.get(p.id)?.forEach((c) => ids.add(c.epo_id)));
  return { holders: holders.length, coPatents: ids.size };
}
