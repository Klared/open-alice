import { useEffect, useState } from "react";
import type { FieldPeopleFile, FieldTaxonomyFile } from "../types/fieldPeople";
import { parseFieldTaxonomy } from "../lib/fieldTaxonomy";

const files = new Map<string, Promise<FieldTaxonomyFile>>();

function load(people: FieldPeopleFile): Promise<FieldTaxonomyFile> {
  let file = files.get(people.field);
  if (!file) {
    file = fetch(`data/fields/${people.field}/taxonomy.json`).then(async (res) => {
      // Some servers answer a missing file with the app's own page.
      if (!res.ok || !res.headers.get("content-type")?.includes("json")) throw new Error("this build has no disciplines for the field");
      return parseFieldTaxonomy(await res.json(), people);
    });
    // A failed attempt may be retried when the view is opened again.
    file.catch(() => files.delete(people.field));
    files.set(people.field, file);
  }
  return file;
}

/** The tree of a field other than Quantum, loaded when its Disciplines are first opened. */
export function useFieldTaxonomy(people: FieldPeopleFile | null): { file: FieldTaxonomyFile | null; loading: boolean; error: string | null } {
  const [loaded, setLoaded] = useState<{ of: FieldPeopleFile; file: FieldTaxonomyFile | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!people) return;
    let alive = true;
    load(people)
      .then((file) => alive && setLoaded({ of: people, file, error: null }))
      .catch((err: unknown) => alive && setLoaded({ of: people, file: null, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      alive = false;
    };
  }, [people]);
  const own = people && loaded?.of === people ? loaded : null;
  return { file: own?.file ?? null, loading: people != null && !own, error: own?.error ?? null };
}
