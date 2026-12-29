import type { MapMode, Person } from "../types";
import { isGeoScope } from "./institutions";
import { isPatentHolder } from "./patents";
import { hasShares } from "./ternary";

/**
 * How Axes and Domains draw the current population. It is not a user choice:
 * the scope decides it. A whole region (New Nordics or a country) has too many
 * people for one dot each, so it is summarised; a single university shows its
 * people.
 *
 * | Scope            | Axes      | Domains                              |
 * | ---------------- | --------- | ------------------------------------ |
 * | Nordics, country | boxplot   | hexdensity                           |
 * | University       | points    | points, or clusters when grouped     |
 *
 * Only Quantum can be grouped: in the other fields nobody is put under a
 * single subfield, so their views pass `groupByPrimary` as false.
 */
export type Representation = "points" | "boxplot" | "hexdensity" | "clusters";

export function representationFor(mapMode: MapMode, scope: string, groupByPrimary: boolean): Representation {
  const broad = isGeoScope(scope);
  if (mapMode === "cartesian") return broad ? "boxplot" : "points";
  if (mapMode === "domains") return broad ? "hexdensity" : groupByPrimary ? "clusters" : "points";
  return "points";
}

/** Axes and Domains: the two views that draw people on a canvas and offer the cog's filters. */
export function isScatterMode(mapMode: MapMode): boolean {
  return mapMode === "cartesian" || mapMode === "domains";
}

/** Whether a view has a place for this person. Everyone has one on Quantum's axes. */
export function canPlace(person: Person, mapMode: MapMode): boolean {
  if (mapMode === "domains") return person.fieldRecord ? person.fieldMix != null : hasShares(person);
  if (mapMode === "cartesian") return person.x != null && person.y != null;
  return true;
}

/**
 * The people a view draws, so the panel and the footer count the same set as
 * the canvas: patent holders only when Axes or Domains filters for them, and
 * in Domains only people with a domain mix to place in the triangle.
 * Researchers of the other fields all stay, since many cannot be placed; the
 * canvas says how many it draws. They have no patents to filter by.
 */
export function drawnPeople(people: Person[], mapMode: MapMode, patentHolders: boolean): Person[] {
  let out = people;
  if (isScatterMode(mapMode) && patentHolders) out = out.filter((p) => p.fieldRecord || isPatentHolder(p));
  if (mapMode === "domains") out = out.filter((p) => p.fieldRecord || hasShares(p));
  return out;
}
