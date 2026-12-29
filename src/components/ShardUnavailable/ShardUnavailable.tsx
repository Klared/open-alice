import { SHARD_LABELS, type ShardField, type ShardId, type Subfield } from "../../lib/shards";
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

/** Stands in for the views of a field whose researchers are not in the app's data. */
export default function ShardUnavailable({ shard, field, error }: { shard: ShardId; field?: ShardField; error: string | null }) {
  const name = SHARD_LABELS[shard];
  return (
    <section className="shard-unavailable" aria-labelledby="shard-unavailable-title">
      <h1 id="shard-unavailable-title">{name} has no researcher data yet</h1>
      <p>
        {field?.counts
          ? "Only paper totals have been published for this field. Researchers and places cannot be shown yet."
          : "The papers of this field have not been published to the app, so there is nothing to map yet."}
      </p>
      {error && <p role="alert">The description of this field could not be loaded.</p>}
      {field && (
        <>
          <h2>Planned subfields</h2>
          <SubfieldList items={field.subfields} />
        </>
      )}
    </section>
  );
}
