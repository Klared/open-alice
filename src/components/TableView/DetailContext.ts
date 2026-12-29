import { createContext } from "react";
import type { Collaborations, Person } from "../../types";
import type { FieldAxes } from "../../types/fieldPeople";

/** Whole-dataset lookups for the person detail panel (collaborators can sit outside the current scope/table page). */
export interface DetailData {
  collaborations: Collaborations | null;
  peopleById: Map<string, Person>;
  /** The active field with its subfields; null in Quantum. */
  field: FieldAxes | null;
  /** That field's first year of the selected period; 0 for all years. */
  cutoff: number;
  /** The Quantum researchers, whatever the active field. */
  quantumById: Map<string, Person>;
}

export const DetailContext = createContext<DetailData>({ collaborations: null, peopleById: new Map(), field: null, cutoff: 0, quantumById: new Map() });
