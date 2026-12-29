import type { Person, TimeWindow } from "../types";
import type { FieldPerson } from "../types/fieldPeople";

/** A researcher of Photonics or Nanofabrication as the views' Person. What is not known stays null. */
export function toPerson(record: FieldPerson, window: TimeWindow): Person {
  return {
    id: record.id,
    name: record.name,
    institution: record.institution,
    university: record.university,
    country: record.country ?? "",
    topic: record.topic ?? "",
    topics: record.topics,
    x: record.x,
    y: record.y,
    quantum_h_index: record.field_h_index,
    global_h_index: record.global_h_index,
    h_index: record.global_h_index,
    total_papers: record.total_papers,
    quantum_papers: record.field_papers,
    // Patents were only collected for Quantum; the views must not offer them here.
    total_patents: 0,
    quantum_patents: 0,
    first_year: record.first_year,
    last_year: record.last_year,
    yearly: record.yearly,
    merged_from: record.merged_from,
    current_institution: record.current_institution,
    fieldRecord: record,
    fieldMix: record.mix[window],
  };
}

/** Whether they count in a subfield for a period: the rule of the shard totals. `cutoff` is the first year of the period, 0 for all years. */
export function inSubfield(person: Person, subfield: string, cutoff: number): boolean {
  const last = person.fieldRecord?.subfields[subfield]?.last_year;
  return last != null && last >= cutoff;
}
