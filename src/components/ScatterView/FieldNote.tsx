import type { MapMode, Person } from "../../types";
import type { FieldAxes } from "../../types/fieldPeople";

const count = (n: number) => n.toLocaleString("en").replace(/,/g, "\u202f");

interface FieldNoteProps {
  field: FieldAxes;
  mapMode: MapMode;
  /** A whole region: people are summarised, not drawn one by one. */
  broad: boolean;
  placed: number;
  /** Everyone of the current place, period and subfield. */
  people: Person[];
  /** Middle of the plot, for the message shown when it is empty. */
  centre: number;
}

/** What Axes and Domains of another field show, whom they leave out, and how far to trust them. */
export default function FieldNote({ field, mapMode, broad, placed, people, centre }: FieldNoteProps) {
  const domains = mapMode === "domains";
  const total = people.length;
  const noWorks = people.filter((p) => p.x == null).length;
  const noEvidence = people.filter((p) => p.x != null && p.y == null).length;
  const missing = [
    noWorks > 0 && `total works unknown for ${noWorks === total ? "all of them" : placed + noWorks === total ? "the rest" : count(noWorks)}`,
    noEvidence > 0 && `no sign of theory or application in the papers of ${count(noEvidence)}`,
  ].filter(Boolean);
  return (
    <>
      <div className="field-note" role="note">
        <p className="field-note-count">
          {domains
            ? `${count(placed)} of ${count(total)} people have a paper in a subfield`
            : `${count(placed)} of ${count(total)} people can be placed${missing.length ? `; ${missing.join(", ")}` : ""}`}
        </p>
        {domains ? (
          <p>
            Placement is provisional. With {field.subfields.length} corners, different mixes can share a position.
            {broad ? " Stronger colour means more people, on a logarithmic scale." : " People with the same mix are set side by side around it."}
          </p>
        ) : (
          <p>
            Tourist to Resident: share of their work in {field.name}. Thinker to Builder: theoretical to applied.
            {noWorks > 0 && " Total works are known only for people who are also in Quantum, so this is not a balanced sample."}
          </p>
        )}
      </div>
      {placed === 0 && (
        <div className="field-empty" role="status" style={{ left: centre }}>
          {total === 0
            ? `No ${field.name} researchers here in this period.`
            : domains
              ? `None of the ${count(total)} people here has a paper in a subfield in this period.`
              : `None of the ${count(total)} people here can be placed: ${missing.join(", ")}.`}
        </div>
      )}
    </>
  );
}
