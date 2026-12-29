import { useEffect, useState } from "react";
import type { Collaborations } from "../types";
import type { FieldPeopleFile } from "../types/fieldPeople";
import { parseFieldPeople, type NamedField } from "../lib/fieldData";
import type { ShardId, ShardManifest } from "../lib/shards";

const files = new Map<NamedField, Promise<FieldPeopleFile | null>>();

/** The named researchers of a field, or null when this build has none (they are not in git) or the file does not fit the manifest. */
export function loadFieldPeople(field: NamedField, manifest: ShardManifest): Promise<FieldPeopleFile | null> {
  let file = files.get(field);
  if (!file) {
    file = fetch(`data/fields/${field}/people.json`)
      .then(async (res) => {
        // Some servers answer a missing file with the app's own page.
        if (!res.ok || !res.headers.get("content-type")?.includes("json")) return null;
        return parseFieldPeople(await res.json(), field, manifest);
      })
      .catch((err: unknown) => {
        console.error(err);
        return null;
      });
    files.set(field, file);
  }
  return file;
}

interface Loaded {
  file: FieldPeopleFile | null;
  collaborations: Collaborations | null;
}

/**
 * Loads the researchers of the active field the first time it is opened, and
 * then who they write with. Quantum has its own loader (useDataset).
 */
export function useFieldPeople(shard: ShardId, manifest: ShardManifest | null, manifestFailed: boolean): Loaded & { loading: boolean } {
  const [loaded, setLoaded] = useState<Partial<Record<ShardId, Loaded>>>({});
  useEffect(() => {
    if (shard === "quantum" || !manifest) return;
    let alive = true;
    void loadFieldPeople(shard, manifest).then((file) => {
      if (!alive) return;
      setLoaded((old) => (old[shard] ? old : { ...old, [shard]: { file, collaborations: null } }));
      if (!file) return;
      fetch(`data/fields/${shard}/collaborations.json`)
        .then((res) => (res.ok ? (res.json() as Promise<Collaborations>) : null))
        .then((collaborations) => alive && setLoaded((old) => ({ ...old, [shard]: { file, collaborations } })))
        .catch(() => {}); // optional: the profile says when there are none
    });
    return () => {
      alive = false;
    };
  }, [shard, manifest]);
  const own = loaded[shard];
  return { file: own?.file ?? null, collaborations: own?.collaborations ?? null, loading: shard !== "quantum" && !own && !manifestFailed };
}
