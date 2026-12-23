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
  inventors: CoInventor[];
}

export interface CoInventor {
  id: string;
  name: string;
  /** Shared by the ids of one person: same name, listed together on a patent. */
  identity: string;
}

/** person id -> the co-patents they are an inventor of. */
export type CoPatentIndex = Map<string, CoPatent[]>;

/**
 * One person can sit under two OpenAlex ids. Two ids are taken to be the same
 * person only when they share a name and a patent; a name alone is not enough.
 */
function identities(links: PatentLinks): (id: string) => string {
  const parent = new Map<string, string>();
  const root = (id: string): string => {
    const up = parent.get(id);
    return up === undefined ? id : root(up);
  };
  Object.values(links).forEach((inventors) => {
    const byName = new Map<string, string>();
    inventors.forEach(({ id, name }) => {
      const first = byName.get(name);
      if (first === undefined) byName.set(name, id);
      else if (root(first) !== root(id)) parent.set(root(id), root(first));
    });
  });
  return root;
}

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
  const identity = identities(links);
  Object.entries(links).forEach(([epoId, inventors]) => {
    if (new Set(inventors.map((i) => i.name)).size < 2) return;
    const coPatent: CoPatent = {
      ...records.get(epoId),
      epo_id: epoId,
      inventors: inventors.map((i) => ({ ...i, identity: identity(i.id) })),
    };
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

export interface ExternalInventor {
  identity: string;
  /** The record used to open this person's own university. */
  person: Person;
  universities: string[];
  /** The co-patents, among those given, that this person is an inventor of. */
  patentIds: string[];
}

/** Inventors of `coPatents` who have no record at `university`. */
export function externalInventors(coPatents: CoPatent[], university: string, peopleById: Map<string, Person>): ExternalInventor[] {
  const found = new Map<string, { people: Set<Person>; patentIds: Set<string> }>();
  const local = new Set<string>();
  coPatents.forEach((patent) => {
    patent.inventors.forEach(({ id, identity }) => {
      const person = peopleById.get(id);
      if (!person) return;
      if (person.university === university) local.add(identity);
      const entry = found.get(identity) ?? { people: new Set<Person>(), patentIds: new Set<string>() };
      entry.people.add(person);
      entry.patentIds.add(patent.epo_id);
      found.set(identity, entry);
    });
  });
  return [...found]
    .filter(([identity]) => !local.has(identity))
    .map(([identity, { people, patentIds }]) => ({
      identity,
      person: [...people][0],
      universities: [...new Set([...people].map((p) => p.university))],
      patentIds: [...patentIds],
    }));
}
