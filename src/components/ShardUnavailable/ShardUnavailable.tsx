import { NORDICS_SCOPE, isGeoScope, labelForScope } from "../../lib/institutions";
import { SHARD_LABELS, type FieldTotals, type ShardField, type ShardId, type Subfield } from "../../lib/shards";
import { useAppState } from "../../state/AppState";
import "./ShardUnavailable.css";

function SubfieldList({ items }: { items: Subfield[] }) {
  return (
    <ul>
      {items.map((s) => (
        <li key={s.id}>
          <b>{s.name}</b>
          {s.definition && <p>{s.definition}</p>}
          {s.children && <SubfieldList items={s.children} />}
        </li>
      ))}
    </ul>
  );
}

interface ShardUnavailableProps {
  shard: ShardId;
  field?: ShardField;
  /** Set when the field is on the map, and only its researchers are missing. */
  totals: FieldTotals | null;
  error: string | null;
}

/** Stands in where a field has nothing to draw: no data at all, or a university, whose researchers are not named. */
export default function ShardUnavailable({ shard, field, totals, error }: ShardUnavailableProps) {
  const { state, dispatch } = useAppState();
  const name = SHARD_LABELS[shard];
  const country = totals?.countries.get(state.scope);
  const up = country ? "country:" + country : NORDICS_SCOPE;
  return (
    <section className="shard-unavailable" aria-labelledby="shard-unavailable-title">
      <h1 id="shard-unavailable-title">
        {totals && !isGeoScope(state.scope) ? `${name} at ${labelForScope(state.scope)}` : `${name} has no data yet`}
      </h1>
      <p>
        {totals
          ? "Only totals have been published for this field, so its researchers are not listed by name."
          : "The papers of this field have not been published to the app, so there is nothing to map yet."}
      </p>
      {totals && (
        <button type="button" onClick={() => dispatch({ type: "SET_SCOPE", scope: up })}>
          Back to the map of {labelForScope(up)}
        </button>
      )}
      {error && <p role="alert">The description of this field could not be loaded.</p>}
      {field && (
        <>
          <h2>Subfields</h2>
          <SubfieldList items={field.subfields} />
        </>
      )}
    </section>
  );
}
