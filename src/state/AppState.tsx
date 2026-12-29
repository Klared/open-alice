import { createContext, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import type { BoxOrient, DomainShares, MapMode, TimeWindow } from "../types";
import { NORDICS_SCOPE, isGeoScope } from "../lib/institutions";
import { taxScopeAllowed } from "../lib/taxonomy";
import { representationFor } from "../lib/representation";
import { enterHistoryEntry } from "../lib/navHistory";
import { fieldViewFor, NAMED_FIELDS } from "../lib/fieldData";
import type { ShardId } from "../lib/shards";

/** How the scope panel orders countries and universities. */
export type PlaceSort = "people" | "papers" | "citations" | "name";
/** How the scope panel orders researchers. */
export type PersonSort = "name" | "papers" | "citations";

export interface AppState {
  scope: string; // institution name | "country:XX" | "Nordics"
  mapMode: MapMode;
  boxOrient: BoxOrient;
  timeWindow: TimeWindow; // global time-window filter: narrows people by first_year/last_year across every view
  search: string;
  searchOpen: boolean;
  pinnedPersonId: string | null;
  focusPersonId: string | null; // one-shot request for the current view to pin + zoom to this person
  explorerPersonId: string | null; // person whose "See details" modal (profile + 3D paper explorer) is open
  /** Domains at a single university: gather people by their primary domain instead of the triangle. */
  groupByPrimary: boolean;
  /** Axes and Domains: show only patent holders. Off on a fresh opening and whenever Domains is entered. */
  patentHolders: boolean;
  placeSort: PlaceSort;
  personSort: PersonSort;
  /** The scope panel is folded down to its title. */
  panelMinimized: boolean;
  /** Disciplines: field names beside the wheel (the saved choice: off means they never play on their own). */
  fieldLabels: boolean;
  /** Disciplines: whether the names are on screen right now. Exploring the wheel
   * puts them away without changing the choice above; the cog follows this. */
  fieldLabelsShown: boolean;
  /** Bumped by every "Show labels", so the view replays the names even when the choice was already on. */
  fieldLabelsRequest: number;
  /** The broad field on screen. */
  shard: ShardId;
  /** A Quantum subfield picked in a view's colour bar. Geo sizes places by it, the
   * other views show the people whose strongest subfield it is. It belongs to its
   * field, so it is cleared with the field and kept across places, periods and views. */
  subfield: keyof DomainShares | null;
  /** The same for the other fields: the ID of a subfield in the shard manifest. */
  niche: string | null;
  /** The fields other than Quantum whose researchers have loaded. Without them such a field only has its map. */
  namedFields: readonly ShardId[];
}

// The few display choices worth keeping between visits. Scope, search, the
// pinned person and the patent filter deliberately start fresh.
interface Preferences {
  groupByPrimary: boolean;
  boxOrient: BoxOrient;
  placeSort: PlaceSort;
  personSort: PersonSort;
  fieldLabels: boolean;
}

const PREFERENCES_KEY = "openalice.preferences";
const LEGACY_VIEW_CONFIG_KEY = "openalice.viewConfig";

const PLACE_SORTS: readonly PlaceSort[] = ["people", "papers", "citations", "name"];
const PERSON_SORTS: readonly PersonSort[] = ["name", "papers", "citations"];
const BOX_ORIENTS: readonly BoxOrient[] = ["h", "v"];

function loadPreferences(): Partial<Preferences> {
  if (typeof window === "undefined") return {};
  try {
    window.localStorage.removeItem(LEGACY_VIEW_CONFIG_KEY);
    const parsed = JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) ?? "null") as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    // A stale or hand-edited entry is dropped field by field rather than trusted.
    const out: Partial<Preferences> = {};
    if (typeof parsed.groupByPrimary === "boolean") out.groupByPrimary = parsed.groupByPrimary;
    if (typeof parsed.fieldLabels === "boolean") out.fieldLabels = parsed.fieldLabels;
    if (BOX_ORIENTS.includes(parsed.boxOrient as BoxOrient)) out.boxOrient = parsed.boxOrient as BoxOrient;
    if (PLACE_SORTS.includes(parsed.placeSort as PlaceSort)) out.placeSort = parsed.placeSort as PlaceSort;
    if (PERSON_SORTS.includes(parsed.personSort as PersonSort)) out.personSort = parsed.personSort as PersonSort;
    return out;
  } catch {
    return {};
  }
}

function savePreferences(state: AppState): void {
  if (typeof window === "undefined") return;
  const prefs: Preferences = {
    groupByPrimary: state.groupByPrimary,
    boxOrient: state.boxOrient,
    placeSort: state.placeSort,
    personSort: state.personSort,
    fieldLabels: state.fieldLabels,
  };
  try {
    window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(prefs));
  } catch {
    // localStorage unavailable or full: preferences are best-effort only.
  }
}

function baseInitialState(): AppState {
  return {
    scope: NORDICS_SCOPE,
    mapMode: "geo",
    boxOrient: "h",
    timeWindow: "all",
    search: "",
    searchOpen: false,
    pinnedPersonId: null,
    explorerPersonId: null,
    focusPersonId: null,
    groupByPrimary: false,
    patentHolders: false,
    placeSort: "people",
    personSort: "name",
    panelMinimized: false,
    fieldLabels: true,
    fieldLabelsShown: false,
    fieldLabelsRequest: 0,
    shard: "quantum",
    subfield: null,
    niche: null,
    namedFields: [],
  };
}

function createInitialState(): AppState {
  const state = { ...baseInitialState(), ...loadPreferences() };
  // A link to a researcher: ?researcher=A5035932611 opens them in the list, and
  // adding &researcherView=popup opens their details window instead. With
  // &field=photonics (or nanofabrication) it is their profile in that field.
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const researcher = params.get("researcher");
    if (researcher && /^A\d+$/.test(researcher)) {
      const id = `https://openalex.org/${researcher}`;
      const popup = params.get("researcherView") === "popup";
      const shard = NAMED_FIELDS.find((f) => f === params.get("field")) ?? "quantum";
      return { ...state, shard, mapMode: "list", pinnedPersonId: popup ? null : id, explorerPersonId: popup ? id : null };
    }
  }
  return state;
}

type Action =
  | { type: "SET_SCOPE"; scope: string }
  | { type: "SET_MAP"; mode: MapMode; scope?: string }
  | { type: "SET_BOX_ORIENT"; orient: BoxOrient }
  | { type: "SET_TIME_WINDOW"; window: TimeWindow }
  | { type: "SET_SEARCH"; query: string }
  | { type: "SET_SEARCH_OPEN"; open: boolean }
  | { type: "SET_PINNED"; id: string | null }
  | { type: "OPEN_EXPLORER"; id: string | null }
  | { type: "FOCUS_PERSON"; id: string | null }
  | { type: "REQUEST_FOCUS"; id: string | null }
  | { type: "SET_GROUP_BY_PRIMARY"; on: boolean }
  | { type: "SET_PATENT_HOLDERS"; on: boolean }
  | { type: "SET_PLACE_SORT"; sort: PlaceSort }
  | { type: "SET_PERSON_SORT"; sort: PersonSort }
  | { type: "SET_PANEL_MINIMIZED"; minimized: boolean }
  | { type: "SET_FIELD_LABELS"; on: boolean }
  | { type: "FIELD_LABELS_SHOWN"; shown: boolean }
  | { type: "SET_SHARD"; shard: ShardId }
  | { type: "SET_SUBFIELD"; subfield: keyof DomainShares | null }
  | { type: "SET_NICHE"; niche: string | null }
  | { type: "REVEAL_PERSON" }
  | { type: "FIELD_NAMED"; shard: ShardId }
  | { type: "OPEN_IN_FIELD"; shard: ShardId; id: string; scope: string; window: TimeWindow; popup?: boolean }
  | { type: "RESTORE"; state: AppState };

// Which view a scope change lands in. Geo only draws regions, so a university
// picked there opens in Disciplines (or Axes when the wheel does not cover it);
// Disciplines falls back the same way when its wheel does not cover the scope.
function nextMapMode(mode: MapMode, scope: string): MapMode {
  if (mode === "list" || mode === "domains" || mode === "cartesian") return mode;
  const geo = isGeoScope(scope);
  if (mode === "taxonomy") return taxScopeAllowed(scope) ? mode : geo ? "geo" : "cartesian";
  if (geo) return "geo";
  return taxScopeAllowed(scope) ? "taxonomy" : "cartesian";
}

/** Keeps a field other than Quantum in a view it has, once its researchers are there, and drops the Quantum-only patent filter. */
function settle(state: AppState): AppState {
  if (state.shard === "quantum" || !state.namedFields.includes(state.shard)) return state;
  return { ...state, mapMode: fieldViewFor(state.mapMode, isGeoScope(state.scope)), patentHolders: false };
}

// A summary that fills the canvas (box plots, density) or the Domains triangle
// should not sit behind an open panel, so arriving at one folds the panel.
// Geo and Disciplines are where people navigate from the panel, so arriving
// there opens it again. Anything else leaves the user's choice alone.
function panelOnArrival(prev: AppState, next: AppState): boolean {
  const viewChanged = prev.mapMode !== next.mapMode;
  if (viewChanged && (next.mapMode === "geo" || next.mapMode === "taxonomy")) return false;
  if (viewChanged && next.mapMode === "domains") return true;
  const before = representationFor(prev.mapMode, prev.scope, prev.groupByPrimary);
  const after = representationFor(next.mapMode, next.scope, next.groupByPrimary);
  if (next.mapMode === "cartesian" && after === "boxplot" && (viewChanged || before !== "boxplot")) return true;
  return next.panelMinimized;
}

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "SET_SCOPE": {
      if (action.scope === state.scope) return state;
      const next = settle({ ...state, scope: action.scope, mapMode: state.shard === "quantum" ? nextMapMode(state.mapMode, action.scope) : state.mapMode, pinnedPersonId: null });
      // A field without researcher data has one view, the map; Quantum keeps the one it was left in.
      if (state.shard !== "quantum" && !state.namedFields.includes(state.shard)) return next;
      // Going from the map into a university, the panel is where its researchers are named: leave it as it is.
      if (state.shard !== "quantum" && next.mapMode !== state.mapMode) return next;
      return { ...next, panelMinimized: panelOnArrival(state, next) };
    }
    case "SET_MAP": {
      if (state.shard !== "quantum" && action.mode === "taxonomy") return state;
      // Geo draws regions only: picking it from a university shows that
      // university's country (the caller resolves it), or the Nordics.
      const scope = action.mode === "geo" && !isGeoScope(state.scope) ? (action.scope ?? NORDICS_SCOPE) : state.scope;
      if (action.mode === state.mapMode && scope === state.scope) return state;
      const next: AppState = {
        ...state,
        mapMode: action.mode,
        scope,
        pinnedPersonId: null,
        patentHolders: action.mode === "domains" && state.mapMode !== "domains" ? false : state.patentHolders,
      };
      return { ...next, panelMinimized: panelOnArrival(state, next) };
    }
    case "SET_BOX_ORIENT": {
      if (action.orient === state.boxOrient) return state;
      const next = { ...state, boxOrient: action.orient };
      savePreferences(next);
      return next;
    }
    case "SET_GROUP_BY_PRIMARY": {
      if (action.on === state.groupByPrimary) return state;
      const next = { ...state, groupByPrimary: action.on };
      savePreferences(next);
      return next;
    }
    case "SET_PATENT_HOLDERS":
      return action.on === state.patentHolders || state.shard !== "quantum" ? state : { ...state, patentHolders: action.on, pinnedPersonId: null };
    case "SET_PLACE_SORT": {
      if (action.sort === state.placeSort) return state;
      const next = { ...state, placeSort: action.sort };
      savePreferences(next);
      return next;
    }
    case "SET_PERSON_SORT": {
      if (action.sort === state.personSort) return state;
      const next = { ...state, personSort: action.sort };
      savePreferences(next);
      return next;
    }
    case "SET_PANEL_MINIMIZED":
      return action.minimized === state.panelMinimized ? state : { ...state, panelMinimized: action.minimized };
    case "SET_SHARD":
      if (action.shard === state.shard) return state;
      // Place, period and view stay; what was picked inside the old field does not.
      return settle({
        ...state,
        shard: action.shard,
        mapMode: action.shard === "quantum" ? nextMapMode(state.mapMode, state.scope) : state.mapMode,
        subfield: null,
        niche: null,
        pinnedPersonId: null,
        focusPersonId: null,
        explorerPersonId: null,
        search: "",
        searchOpen: false,
      });
    case "FIELD_NAMED":
      return state.namedFields.includes(action.shard) ? state : settle({ ...state, namedFields: [...state.namedFields, action.shard] });
    case "OPEN_IN_FIELD":
      // The profile the same researcher has in another field, in its list.
      return settle({
        ...state,
        shard: action.shard,
        mapMode: "list",
        scope: action.scope,
        timeWindow: action.window,
        subfield: null,
        niche: null,
        focusPersonId: null,
        pinnedPersonId: action.popup ? null : action.id,
        explorerPersonId: action.popup ? action.id : null,
      });
    case "SET_SUBFIELD":
      // The subfields of the other fields are picked with SET_NICHE.
      if (action.subfield === state.subfield || state.shard !== "quantum") return state;
      // The list keeps an open row, as it does for its other filters.
      return { ...state, subfield: action.subfield, pinnedPersonId: state.mapMode === "list" ? state.pinnedPersonId : null };
    case "SET_NICHE":
      if (action.niche === state.niche || state.shard === "quantum") return state;
      return { ...state, niche: action.niche, pinnedPersonId: state.mapMode === "list" ? state.pinnedPersonId : null };
    case "REVEAL_PERSON":
      // The researcher just asked for is outside the picked subfield: widen to the whole field, keep them.
      return state.subfield || state.niche ? { ...state, subfield: null, niche: null } : state;
    case "SET_FIELD_LABELS": {
      const next = {
        ...state,
        fieldLabels: action.on,
        fieldLabelsRequest: action.on ? state.fieldLabelsRequest + 1 : state.fieldLabelsRequest,
      };
      if (action.on !== state.fieldLabels) savePreferences(next);
      return next;
    }
    case "FIELD_LABELS_SHOWN":
      return action.shown === state.fieldLabelsShown ? state : { ...state, fieldLabelsShown: action.shown };
    case "SET_TIME_WINDOW": {
      if (action.window === state.timeWindow) return state;
      return { ...state, timeWindow: action.window };
    }
    case "SET_SEARCH":
      return { ...state, search: action.query };
    case "SET_SEARCH_OPEN":
      return { ...state, searchOpen: action.open, search: action.open ? state.search : "" };
    case "SET_PINNED":
      return { ...state, pinnedPersonId: action.id };
    case "FOCUS_PERSON":
      return { ...state, focusPersonId: action.id, pinnedPersonId: action.id ?? state.pinnedPersonId, explorerPersonId: null };
    case "REQUEST_FOCUS":
      // Asks the view on screen to find, pin and frame this person; the view pins them itself.
      return action.id === state.focusPersonId ? state : { ...state, focusPersonId: action.id };
    case "OPEN_EXPLORER":
      return { ...state, explorerPersonId: action.id };
    case "RESTORE":
      // Back and Forward bring back what was chosen, not what a view is
      // showing this moment (the field names come and go with exploring).
      // Which fields have loaded is a fact of now, too.
      return settle({ ...action.state, namedFields: state.namedFields, fieldLabelsShown: state.fieldLabelsShown, fieldLabelsRequest: state.fieldLabelsRequest });
    default:
      return state;
  }
}

interface AppContextValue {
  state: AppState;
  dispatch: React.Dispatch<Action>;
  /** Counts the times a page was put back by Back/Forward, so views holding their own state can start afresh. */
  restoreSeq: number;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, createInitialState);
  const [restoreSeq, setRestoreSeq] = useState(0);
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);
  // Back and Forward between researcher pages (see lib/navHistory).
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const restored = enterHistoryEntry(event.state, latest.current);
      if (!restored) return;
      dispatch({ type: "RESTORE", state: restored });
      setRestoreSeq((n) => n + 1);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return <AppContext.Provider value={{ state, dispatch, restoreSeq }}>{children}</AppContext.Provider>;
}

export function useAppState(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useAppState must be used within AppStateProvider");
  return ctx;
}
