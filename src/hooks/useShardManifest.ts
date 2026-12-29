import { useEffect, useState } from "react";
import { parseShardManifest, type ShardManifest } from "../lib/shards";

const MANIFEST_URL = "data/shards/manifest.json";

/**
 * Loads what the data repository says about each field. Quantum does not
 * depend on it: without a valid file the other fields simply stay unavailable.
 */
export function useShardManifest(): { manifest: ShardManifest | null; error: string | null } {
  const [result, setResult] = useState<{ manifest: ShardManifest | null; error: string | null }>({ manifest: null, error: null });
  useEffect(() => {
    let alive = true;
    fetch(MANIFEST_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load ${MANIFEST_URL}: ${res.status}`);
        return res.json();
      })
      .then((json) => alive && setResult({ manifest: parseShardManifest(json), error: null }))
      .catch((err: unknown) => {
        console.error(err);
        if (alive) setResult({ manifest: null, error: err instanceof Error ? err.message : "Failed to load the fields" });
      });
    return () => {
      alive = false;
    };
  }, []);
  return result;
}
