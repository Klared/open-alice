import type { MapMode, Person, TimeWindow } from "../../types";
import type { FieldAxes } from "../../types/fieldPeople";

/** Why a researcher of another field has no place in Axes or Domains. */
export function unplacedReason(person: Person, field: FieldAxes, mapMode: MapMode, window: TimeWindow): string {
  if (mapMode === "domains") {
    const period = window === "all" ? "" : ` of the last ${window === "last5" ? 5 : 10} years`;
    return `Not shown in this view: none of their ${field.name} papers${period} is in a subfield.`;
  }
  const missing = [
    person.x == null && "their total works are unknown",
    person.y == null && "their papers give no sign of theory or application",
  ].filter(Boolean);
  return `Not shown in this view: ${missing.join(", and ")}.`;
}
