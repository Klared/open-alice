import type { FieldAxes } from "../types/fieldPeople";
import type { CorpusPaper, FieldPaper, PersonPaper } from "./personPapers";
import { DOMAIN_COLORS_VIVID } from "./ternary.ts";

/** The colours blended on a paper, with weights that sum to 1. */
export type Tint = readonly (readonly [colour: string, weight: number])[];
export type TintOf = (paper: CorpusPaper) => Tint;

/** A paper that is in no subfield. */
export const NO_SUBFIELD_COLOUR = "#b4b4af";

/** Quantum: the paper's shares of the three domains. */
export const domainTint: TintOf = (paper) => {
  const { sensing, communication, computing } = paper as PersonPaper;
  return [
    [DOMAIN_COLORS_VIVID.sensing, sensing],
    [DOMAIN_COLORS_VIVID.communication, communication],
    [DOMAIN_COLORS_VIVID.computing, computing],
  ];
};

/** Another field: an even blend of the subfields the paper is in. Being in one says nothing about the others, so there are no shares to show. */
export const subfieldTint =
  (field: FieldAxes): TintOf =>
  (paper) => {
    const own = (paper as FieldPaper).subfields;
    return own.length ? own.map((i) => [field.subfields[i].colour, 1 / own.length] as const) : [[NO_SUBFIELD_COLOUR, 1]];
  };
